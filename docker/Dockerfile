ARG PULUMI_VERSION=3.278.0
FROM pulumi/pulumi-nodejs:${PULUMI_VERSION}

RUN apt-get update \
  && apt-get install -y --no-install-recommends unzip \
  && curl --proto "=https" --tlsv1.2 -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-$(uname -m).zip" -o /tmp/awscliv2.zip \
  && unzip -q /tmp/awscliv2.zip -d /tmp \
  && /tmp/aws/install \
  && rm -rf /tmp/aws /tmp/awscliv2.zip \
  && apt-get purge -y unzip \
  && apt-get autoremove -y \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace

CMD ["bash"]
