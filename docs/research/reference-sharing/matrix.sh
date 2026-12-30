#!/bin/sh
set -eu
sh docs/research/reference-sharing/measure.sh \
 deep-one-ref-1 shared-one-ref-1 shared-all-ref-1 deep-all-ref-1 \
 shared-one-ref-2 deep-one-ref-2 deep-all-ref-2 shared-all-ref-2
