//! A bounded JSON syntax pass followed by a duplicate-rejecting parse.
//! Numeric tokens remain borrowed so type and range checks precede rounding.

use std::borrow::Cow;
use std::mem::size_of;

use super::{Result, Stage};

const MAX_DEPTH: u64 = 16;
const MAX_TOKENS: u64 = 100_000;

pub(super) enum Value<'a> {
    Null,
    Bool(bool),
    Number(&'a str),
    String(Cow<'a, str>),
    Array(Vec<Value<'a>>),
    Object(Vec<(Cow<'a, str>, Value<'a>)>),
}

impl<'a> Value<'a> {
    pub fn get(&self, key: &str) -> Option<&Self> {
        let Self::Object(fields) = self else {
            return None;
        };
        fields
            .binary_search_by(|(name, _)| name.as_ref().cmp(key))
            .ok()
            .map(|index| &fields[index].1)
    }
}

pub(super) fn parse<'a>(
    raw: &'a [u8],
    input_bytes: usize,
    stage: &Stage<'_>,
) -> Result<(Value<'a>, usize)> {
    let raw = std::str::from_utf8(raw).map_err(|_| stage.malformed("utf8"))?;
    let mut lexer = Lexer {
        remaining: raw,
        stage,
    };
    let mut depth = 0u64;
    let mut tokens = 0u64;
    let mut escaped_bytes = 0usize;
    while let Some(token) = lexer.next()? {
        tokens += 1;
        stage.capped(tokens, MAX_TOKENS, "json-token-limit")?;
        match token {
            "{" | "[" => {
                depth += 1;
                stage.capped(depth, MAX_DEPTH, "json-depth-limit")?;
            }
            "}" | "]" => depth = depth.saturating_sub(1),
            _ if token.starts_with('"') && token.contains('\\') => escaped_bytes += token.len(),
            _ => {}
        }
        if tokens % 1024 == 0 {
            stage.checkpoint()?;
        }
    }
    // Account for geometric vector growth (including reallocation overlap)
    // and one decoded copy of escaped strings. Whitespace costs only input bytes.
    let parse_bytes = tokens as usize * 3 * size_of::<(Cow<'_, str>, Value<'_>)>() + escaped_bytes;
    stage.reserve(&[input_bytes, parse_bytes])?;
    lexer.remaining = raw;
    let mut parser = Parser {
        lexer,
        lookahead: None,
    };
    let root = parser.value(0)?;
    if parser.take()?.is_some() {
        return Err(stage.malformed("json-syntax"));
    }
    Ok((root, parse_bytes))
}

struct Lexer<'a, 's> {
    remaining: &'a str,
    stage: &'s Stage<'s>,
}

impl<'a> Lexer<'a, '_> {
    fn next(&mut self) -> Result<Option<&'a str>> {
        self.remaining = self.remaining.trim_start_matches([' ', '\t', '\r', '\n']);
        let bytes = self.remaining.as_bytes();
        let Some(&first) = bytes.first() else {
            return Ok(None);
        };
        let end = match first {
            b'{' | b'}' | b'[' | b']' | b',' | b':' => 1,
            b'"' => {
                let mut cursor = 1;
                loop {
                    match bytes.get(cursor) {
                        Some(b'"') => break cursor + 1,
                        Some(b'\\') => cursor += 2,
                        Some(_) => cursor += 1,
                        None => return Err(self.stage.malformed("json-syntax")),
                    }
                }
            }
            _ => self
                .remaining
                .find([' ', '\t', '\r', '\n', '{', '}', '[', ']', ',', ':', '"'])
                .unwrap_or(self.remaining.len()),
        };
        let (token, remaining) = self.remaining.split_at(end);
        self.remaining = remaining;
        Ok(Some(token))
    }
}

struct Parser<'a, 's> {
    lexer: Lexer<'a, 's>,
    lookahead: Option<&'a str>,
}

impl<'a> Parser<'a, '_> {
    fn peek(&mut self) -> Result<Option<&'a str>> {
        if self.lookahead.is_none() {
            self.lookahead = self.lexer.next()?;
        }
        Ok(self.lookahead)
    }

    fn take(&mut self) -> Result<Option<&'a str>> {
        let next = self.peek()?;
        self.lookahead = None;
        Ok(next)
    }

    fn require(&mut self, expected: &str) -> Result<()> {
        if self.take()? != Some(expected) {
            return Err(self.lexer.stage.malformed("json-syntax"));
        }
        Ok(())
    }

    fn value(&mut self, depth: u64) -> Result<Value<'a>> {
        let stage = self.lexer.stage;
        let token = self.take()?.ok_or_else(|| stage.malformed("json-syntax"))?;
        match token {
            "null" => Ok(Value::Null),
            "true" => Ok(Value::Bool(true)),
            "false" => Ok(Value::Bool(false)),
            "[" => self
                .sequence("]", |parser| parser.value(depth + 1), depth + 1)
                .map(Value::Array),
            "{" => {
                let mut fields = self.sequence(
                    "}",
                    |parser| {
                        let key = parser
                            .take()?
                            .ok_or_else(|| stage.malformed("json-syntax"))?;
                        let key = string(key, stage)?;
                        parser.require(":")?;
                        Ok((key, parser.value(depth + 1)?))
                    },
                    depth + 1,
                )?;
                fields.sort_unstable_by(|a, b| a.0.cmp(&b.0));
                if fields.windows(2).any(|pair| pair[0].0 == pair[1].0) {
                    return Err(stage.malformed("duplicate-key"));
                }
                Ok(Value::Object(fields))
            }
            _ if token.starts_with('"') => string(token, stage).map(Value::String),
            _ if is_number(token) => Ok(Value::Number(token)),
            _ => Err(stage.malformed("json-syntax")),
        }
    }

    fn sequence<T>(
        &mut self,
        end: &str,
        mut read: impl FnMut(&mut Self) -> Result<T>,
        depth: u64,
    ) -> Result<Vec<T>> {
        let stage = self.lexer.stage;
        stage.capped(depth, MAX_DEPTH, "json-depth-limit")?;
        let mut items = Vec::new();
        if self.peek()? != Some(end) {
            loop {
                if items.len() % 1024 == 0 {
                    stage.checkpoint()?;
                }
                let value = read(self)?;
                items
                    .try_reserve(1)
                    .map_err(|_| stage.allocation_failed())?;
                items.push(value);
                if self.peek()? == Some(end) {
                    break;
                }
                self.require(",")?;
            }
        }
        self.require(end)?;
        Ok(items)
    }
}

fn string<'a>(token: &'a str, stage: &Stage<'_>) -> Result<Cow<'a, str>> {
    let contents = token
        .strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
        .ok_or_else(|| stage.malformed("json-syntax"))?;
    if contents.bytes().any(|byte| byte < 0x20) {
        return Err(stage.malformed("json-syntax"));
    }
    if !contents.contains('\\') {
        return Ok(Cow::Borrowed(contents));
    }
    unescape(contents, stage).map(Cow::Owned)
}

fn unescape(mut contents: &str, stage: &Stage<'_>) -> Result<String> {
    let mut text = String::new();
    text.try_reserve_exact(contents.len())
        .map_err(|_| stage.allocation_failed())?;
    while let Some((prefix, escaped)) = contents.split_once('\\') {
        text.push_str(prefix);
        let (escape, suffix) = escaped
            .split_at_checked(1)
            .ok_or_else(|| stage.malformed("json-syntax"))?;
        contents = suffix;
        let character = match escape {
            "\"" => '"',
            "\\" => '\\',
            "/" => '/',
            "b" => '\x08',
            "f" => '\x0c',
            "n" => '\n',
            "r" => '\r',
            "t" => '\t',
            "u" => unicode_escape(&mut contents, stage)?,
            _ => return Err(stage.malformed("json-syntax")),
        };
        text.push(character);
    }
    text.push_str(contents);
    Ok(text)
}

fn unicode_escape(contents: &mut &str, stage: &Stage<'_>) -> Result<char> {
    fn code_unit(contents: &mut &str, stage: &Stage<'_>) -> Result<u32> {
        let (hex, rest) = contents
            .split_at_checked(4)
            .ok_or_else(|| stage.malformed("json-syntax"))?;
        if !hex.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(stage.malformed("json-syntax"));
        }
        *contents = rest;
        Ok(u32::from_str_radix(hex, 16).expect("checked hexadecimal escape"))
    }
    let head = code_unit(contents, stage)?;
    let codepoint = if (0xd800..=0xdbff).contains(&head) {
        *contents = contents
            .strip_prefix("\\u")
            .ok_or_else(|| stage.malformed("unicode"))?;
        let tail = code_unit(contents, stage)?;
        if !(0xdc00..=0xdfff).contains(&tail) {
            return Err(stage.malformed("unicode"));
        }
        0x10000 + ((head - 0xd800) << 10) + (tail - 0xdc00)
    } else {
        head
    };
    char::from_u32(codepoint).ok_or_else(|| stage.malformed("unicode"))
}

fn is_number(token: &str) -> bool {
    let mut bytes = token.bytes().peekable();
    if bytes.peek() == Some(&b'-') {
        bytes.next();
    }
    match bytes.next() {
        Some(b'0') => {}
        Some(b'1'..=b'9') => while bytes.next_if(u8::is_ascii_digit).is_some() {},
        _ => return false,
    }
    if bytes.next_if_eq(&b'.').is_some() {
        if bytes.next_if(u8::is_ascii_digit).is_none() {
            return false;
        }
        while bytes.next_if(u8::is_ascii_digit).is_some() {}
    }
    if bytes.next_if(|byte| matches!(byte, b'e' | b'E')).is_some() {
        bytes.next_if(|byte| matches!(byte, b'+' | b'-'));
        if bytes.next_if(u8::is_ascii_digit).is_none() {
            return false;
        }
        while bytes.next_if(u8::is_ascii_digit).is_some() {}
    }
    bytes.next().is_none()
}
