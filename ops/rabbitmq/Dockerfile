FROM rabbitmq:4.4.2-alpine
ENV RABBITMQ_NODENAME=rabbit@localhost
COPY ops/rabbitmq/20-tls.conf /etc/rabbitmq/conf.d/20-tls.conf
COPY ops/rabbitmq/start.sh /usr/local/bin/twiggy-broker
EXPOSE 5671
ENTRYPOINT ["/bin/sh", "/usr/local/bin/twiggy-broker"]
