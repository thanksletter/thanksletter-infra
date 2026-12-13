import type { CertificateSpec } from "../certificate";
import { coversHost } from "../container-service";
import { belongsToZone, normalizeDomain } from "../domain";
import type { EnvironmentsSpec } from "../environment";
import type { LoadBalancersSpec } from "../load-balancer";
import { ConfigErrors, FieldReader, readNamedEntries } from "../validation";
import {
  type DistributionSecretSpec,
  type DistributionSecretsSpec,
  type DistributionSpec,
  type DistributionsSpec,
  PRICE_CLASSES,
} from "./spec";

const ERROR_TITLE = "CloudFront 배포 설정이 올바르지 않습니다";
const SECRET_ERROR_TITLE = "CloudFront 배포 비밀 설정이 올바르지 않습니다";
const CACHED_PATH_PATTERN = /^\/[A-Za-z0-9_\-./]*\*?$/;
const ORIGIN_VERIFY_TOKEN_PATTERN = /^[A-Za-z0-9]{32,128}$/;
const BASIC_AUTH_USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,64}$/;
const BASIC_AUTH_PASSWORD_PATTERN = /^[\x21-\x7E]{8,128}$/;
const DEFAULT_BASIC_AUTH = false;
const MIN_CACHED_PATHS = 1;
const MAX_CACHED_PATHS = 24;
const DEFAULT_PROTECT = false;
const INTERNET_FACING = "internet-facing";
const CLOUDFRONT_INGRESS = "cloudfront";

const DISTRIBUTION_KEY = {
  loadBalancer: "loadBalancer",
  originDomain: "originDomain",
  cachedPaths: "cachedPaths",
  priceClass: "priceClass",
  basicAuth: "basicAuth",
  protect: "protect",
} as const satisfies { [K in keyof DistributionSpec]-?: K };
const DISTRIBUTION_KEYS: readonly string[] = Object.values(DISTRIBUTION_KEY);

const SECRET_KEY = {
  originVerifyToken: "originVerifyToken",
  basicAuthUsername: "basicAuthUsername",
  basicAuthPassword: "basicAuthPassword",
} as const satisfies { [K in keyof DistributionSecretSpec]-?: K };
const SECRET_KEYS: readonly string[] = Object.values(SECRET_KEY);

function parseCachedPaths(reader: FieldReader): string[] {
  const at = reader.at(DISTRIBUTION_KEY.cachedPaths);
  const paths = reader.stringList(DISTRIBUTION_KEY.cachedPaths, MIN_CACHED_PATHS);
  if (paths.length > MAX_CACHED_PATHS) {
    reader.errors.add(`${at}: 캐시 경로는 ${MAX_CACHED_PATHS}개까지 지정할 수 있습니다.`);
  }
  paths.forEach((path, index) => {
    if (!CACHED_PATH_PATTERN.test(path)) {
      reader.errors.add(`${at}[${index}]: ${path} 는 / 로 시작하는 경로여야 합니다.`);
    }
  });
  if (new Set(paths).size !== paths.length) {
    reader.errors.add(`${at}: 중복된 경로가 있습니다.`);
  }
  return paths;
}

export function parseDistributionsSpec(value: unknown, path = "distributions"): DistributionsSpec {
  const errors = new ConfigErrors();
  const specs: DistributionsSpec = {};
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    const reader = FieldReader.of(entry, `${path}.${name}`, DISTRIBUTION_KEYS, errors);
    if (reader === null) {
      continue;
    }
    specs[name] = {
      loadBalancer: reader.string(DISTRIBUTION_KEY.loadBalancer),
      originDomain: normalizeDomain(reader.string(DISTRIBUTION_KEY.originDomain)),
      cachedPaths: parseCachedPaths(reader),
      priceClass: reader.oneOf(DISTRIBUTION_KEY.priceClass, PRICE_CLASSES),
      basicAuth: reader.boolean(DISTRIBUTION_KEY.basicAuth, DEFAULT_BASIC_AUTH),
      protect: reader.boolean(DISTRIBUTION_KEY.protect, DEFAULT_PROTECT),
    };
  }
  errors.throwIfAny(ERROR_TITLE);
  return specs;
}

export interface DistributionReferences {
  certificate: CertificateSpec;
  loadBalancers: LoadBalancersSpec;
  environments: EnvironmentsSpec;
}

export function distributionAliases(environments: EnvironmentsSpec, distribution: string): string[] {
  return [...environments.values()].flatMap((environment) =>
    environment.dns?.distribution === distribution ? [...environment.dns.records, ...environment.dns.redirects] : [],
  );
}

export function distributionRedirects(environments: EnvironmentsSpec, distribution: string): Record<string, string> {
  return Object.fromEntries(
    [...environments.values()].flatMap((environment) =>
      environment.dns?.distribution === distribution
        ? environment.dns.redirects.map((redirect) => [redirect, environment.dns?.records[0] ?? ""] as const)
        : [],
    ),
  );
}

export function validateDistributionsSpec(
  specs: DistributionsSpec,
  references: DistributionReferences,
  path = "distributions",
): void {
  const errors = new ConfigErrors();
  const origins = new Map<string, string>();
  for (const [name, spec] of Object.entries(specs)) {
    const at = `${path}.${name}`;
    const loadBalancer = references.loadBalancers[spec.loadBalancer];
    if (loadBalancer === undefined) {
      errors.add(`${at}.${DISTRIBUTION_KEY.loadBalancer}: ${spec.loadBalancer} 로드 밸런서가 없습니다.`);
    } else if (loadBalancer.scheme !== INTERNET_FACING) {
      errors.add(`${at}.${DISTRIBUTION_KEY.loadBalancer}: ${INTERNET_FACING} 로드 밸런서만 원본으로 사용할 수 있습니다.`);
    }

    const originAt = `${at}.${DISTRIBUTION_KEY.originDomain}`;
    if (!belongsToZone(spec.originDomain, references.certificate.zoneName)) {
      errors.add(`${originAt}: ${spec.originDomain} 은 ${references.certificate.zoneName} 영역의 도메인이 아닙니다.`);
    }
    if (!coversHost(references.certificate, spec.originDomain)) {
      errors.add(`${originAt}: ${spec.originDomain} 는 인증서에 포함되지 않은 도메인입니다.`);
    }
    const originOwner = origins.get(spec.originDomain);
    if (originOwner !== undefined) {
      errors.add(`${originAt}: ${spec.originDomain} 는 ${originOwner} 에서 이미 사용합니다.`);
    }
    origins.set(spec.originDomain, name);

    const aliases = distributionAliases(references.environments, name);
    if (aliases.length === 0) {
      errors.add(`${at}: 이 배포를 가리키는 환경 DNS 레코드가 없습니다.`);
    }
    if (aliases.includes(spec.originDomain)) {
      errors.add(`${originAt}: 서비스 도메인과 다른 원본 전용 도메인을 지정해야 합니다.`);
    }
    for (const alias of aliases) {
      if (!coversHost(references.certificate, alias)) {
        errors.add(`${at}: ${alias} 는 인증서에 포함되지 않은 도메인입니다.`);
      }
    }
  }
  for (const [env, environment] of references.environments) {
    const dns = environment.dns;
    if (dns === null || dns.distribution === null) {
      continue;
    }
    const target = specs[dns.distribution];
    const dnsAt = `environments.${env}.dns.distribution`;
    if (target === undefined) {
      errors.add(`${dnsAt}: ${dns.distribution} 배포가 없습니다.`);
    } else if (target.loadBalancer !== dns.loadBalancer) {
      errors.add(`${dnsAt}: ${dns.distribution} 배포의 원본은 ${target.loadBalancer} 로드 밸런서입니다.`);
    }
  }
  for (const [name, loadBalancer] of Object.entries(references.loadBalancers)) {
    const fronted = Object.values(specs).some((spec) => spec.loadBalancer === name);
    if (loadBalancer.ingress === CLOUDFRONT_INGRESS && !fronted) {
      errors.add(`${path}: ingress가 ${CLOUDFRONT_INGRESS}인 ${name} 로드 밸런서를 원본으로 사용하는 배포가 없습니다.`);
    }
  }
  errors.throwIfAny(ERROR_TITLE);
}

export function parseDistributionSecretsSpec(value: unknown, path = "distributionSecrets"): DistributionSecretsSpec {
  const errors = new ConfigErrors();
  const specs: DistributionSecretsSpec = {};
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    const reader = FieldReader.of(entry, `${path}.${name}`, SECRET_KEYS, errors);
    if (reader === null) {
      continue;
    }
    const token = reader.string(SECRET_KEY.originVerifyToken);
    if (token !== "" && !ORIGIN_VERIFY_TOKEN_PATTERN.test(token)) {
      errors.add(`${reader.at(SECRET_KEY.originVerifyToken)}: 영문과 숫자 32~128자여야 합니다.`);
    }
    const username = reader.optionalString(SECRET_KEY.basicAuthUsername);
    const password = reader.optionalString(SECRET_KEY.basicAuthPassword);
    if (username !== null && !BASIC_AUTH_USERNAME_PATTERN.test(username)) {
      errors.add(`${reader.at(SECRET_KEY.basicAuthUsername)}: 영문, 숫자, 점, 밑줄, 하이픈 3~64자여야 합니다.`);
    }
    if (password !== null && !BASIC_AUTH_PASSWORD_PATTERN.test(password)) {
      errors.add(`${reader.at(SECRET_KEY.basicAuthPassword)}: 공백을 제외한 ASCII 문자 8~128자여야 합니다.`);
    }
    if ((username === null) !== (password === null)) {
      errors.add(`${path}.${name}: Basic 인증 아이디와 비밀번호를 함께 지정해야 합니다.`);
    }
    specs[name] = { originVerifyToken: token, basicAuthUsername: username, basicAuthPassword: password };
  }
  errors.throwIfAny(SECRET_ERROR_TITLE);
  return specs;
}

export function validateDistributionSecretsSpec(
  secrets: DistributionSecretsSpec,
  distributions: DistributionsSpec,
  path = "distributionSecrets",
): void {
  const errors = new ConfigErrors();
  for (const [name, distribution] of Object.entries(distributions)) {
    const secret = secrets[name];
    if (secret === undefined) {
      errors.add(`${path}.${name}: ${name} 배포의 비밀 설정을 지정해야 합니다.`);
      continue;
    }
    const hasCredentials = secret.basicAuthUsername !== null;
    if (distribution.basicAuth && !hasCredentials) {
      errors.add(`${path}.${name}: ${name} 배포의 Basic 인증 아이디와 비밀번호를 지정해야 합니다.`);
    }
    if (!distribution.basicAuth && hasCredentials) {
      errors.add(`${path}.${name}: ${name} 배포는 Basic 인증을 사용하지 않습니다.`);
    }
  }
  for (const name of Object.keys(secrets)) {
    if (!(name in distributions)) {
      errors.add(`${path}.${name}: ${name} 배포가 없습니다.`);
    }
  }
  errors.throwIfAny(SECRET_ERROR_TITLE);
}
