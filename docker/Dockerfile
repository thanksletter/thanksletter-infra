# Pulumi + Node 공식 이미지 위에 AWS CLI v2를 더한 작업용 이미지
# 버전은 projects/*/package.json의 @pulumi/pulumi 버전과 맞춘다.
ARG PULUMI_VERSION=3.278.0
FROM pulumi/pulumi-nodejs:${PULUMI_VERSION}

# bootstrap.sh, pulumi.sh가 aws sts / aws s3api를 사용한다.
RUN apt-get update \
  && apt-get install -y --no-install-recommends unzip \
  && curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o /tmp/awscliv2.zip \
  && unzip -q /tmp/awscliv2.zip -d /tmp \
  && /tmp/aws/install \
  && rm -rf /tmp/aws /tmp/awscliv2.zip \
  && apt-get purge -y unzip \
  && apt-get autoremove -y \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace

CMD ["bash"]
