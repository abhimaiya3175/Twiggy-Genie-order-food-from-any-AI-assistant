#!/bin/sh
set -eu
: "${RABBITMQ_DEFAULT_USER:?Set broker user}" "${RABBITMQ_DEFAULT_PASS:?Set broker password}"
: "${RABBITMQ_CA_PEM:?Set CA certificate}" "${RABBITMQ_CERT_PEM:?Set server certificate}" "${RABBITMQ_KEY_PEM:?Set server key}"
# Keep the private key out of image layers and the persistent data volume.
umask 077
mkdir -p /run/twiggy-tls
printf '%s\n' "$RABBITMQ_CA_PEM" > /run/twiggy-tls/ca.pem
printf '%s\n' "$RABBITMQ_CERT_PEM" > /run/twiggy-tls/cert.pem
printf '%s\n' "$RABBITMQ_KEY_PEM" > /run/twiggy-tls/key.pem
chown -R rabbitmq:rabbitmq /run/twiggy-tls
unset RABBITMQ_CA_PEM RABBITMQ_CERT_PEM RABBITMQ_KEY_PEM
exec docker-entrypoint.sh rabbitmq-server
