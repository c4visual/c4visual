# The vulnerability scanner of the weekly image scan (.github/workflows/images.yml): Trivy
# (Apache-2.0), pinned by version and digest. It lives in a Dockerfile of its own so Dependabot's
# `docker` entry (.github/dependabot.yml) proposes new releases and digests like for the base
# images. Its vulnerability database is not part of the image: every scan downloads the current one.
FROM aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36
