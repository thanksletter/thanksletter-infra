export const PRICE_CLASSES = ["PriceClass_100", "PriceClass_200", "PriceClass_All"] as const;
export type PriceClass = (typeof PRICE_CLASSES)[number];

export interface DistributionSpec {
  loadBalancer: string;
  originDomain: string;
  cachedPaths: string[];
  priceClass: PriceClass;
  protect: boolean;
}

export type DistributionsSpec = Record<string, DistributionSpec>;

export interface DistributionSecretSpec {
  originVerifyToken: string;
}

export type DistributionSecretsSpec = Record<string, DistributionSecretSpec>;
