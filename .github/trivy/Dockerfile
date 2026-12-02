# The vulnerability scanner of the weekly image scan (.github/workflows/images.yml): Trivy
# (Apache-2.0), pinned by version and digest. It lives in a Dockerfile of its own so Dependabot's
# `docker` entry (.github/dependabot.yml) proposes new releases and digests like for the base
# images. Its vulnerability database is not part of the image: every scan downloads the current one.
FROM aquasec/trivy:0.76.1@sha256:790fd66d1697395d8693d1acaa1ea702406a20f109b6fc7bac8db623eca6c06c
