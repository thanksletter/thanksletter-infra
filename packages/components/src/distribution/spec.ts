export const PRICE_CLASSES = ["PriceClass_100", "PriceClass_200", "PriceClass_All"] as const;
export type PriceClass = (typeof PRICE_CLASSES)[number];

export interface PathOriginSpec {
  path: string;
  distribution: string;
}

export interface DistributionSpec {
  loadBalancer: string;
  originDomain: string;
  cachedPaths: string[];
  pathOrigins: PathOriginSpec[];
  priceClass: PriceClass;
  basicAuth: boolean;
  protect: boolean;
}

export type DistributionsSpec = Record<string, DistributionSpec>;

export interface DistributionSecretSpec {
  originVerifyToken: string;
  basicAuthUsername: string | null;
  basicAuthPassword: string | null;
}

export type DistributionSecretsSpec = Record<string, DistributionSecretSpec>;
