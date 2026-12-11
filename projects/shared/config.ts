import * as pulumi from "@pulumi/pulumi";
import { type NetworkSpec, parseNetworkSpec } from "@thanksletter/components";

export interface SharedConfig {
  network: NetworkSpec;
}

export function loadSharedConfig(): SharedConfig {
  const config = new pulumi.Config();
  return {
    network: parseNetworkSpec(config.requireObject<unknown>("network")),
  };
}
