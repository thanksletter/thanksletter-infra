import * as pulumi from "@pulumi/pulumi";
import {
  type CertificateSpec,
  type NetworkSpec,
  parseCertificateSpec,
  parseNetworkSpec,
} from "@thanksletter/components";

export interface SharedConfig {
  network: NetworkSpec;
  certificate: CertificateSpec;
}

export function loadSharedConfig(): SharedConfig {
  const config = new pulumi.Config();
  return {
    network: parseNetworkSpec(config.requireObject<unknown>("network")),
    certificate: parseCertificateSpec(config.requireObject<unknown>("certificate")),
  };
}
