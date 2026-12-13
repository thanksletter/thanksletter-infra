import type { NetworkSpec } from "../network";
import type { BucketsSpec } from "../storage";
import { ConfigErrors, FieldReader, isFields, readNamedEntries } from "../validation";
import { type AccessLogsSpec, LOAD_BALANCER_SCHEMES, type LoadBalancerSpec, type LoadBalancersSpec } from "./spec";

const ERROR_TITLE = "로드 밸런서 설정이 올바르지 않습니다";
const IDLE_TIMEOUT = { min: 1, max: 4000, fallback: 60 };
const DEFAULT_PROTECT = false;
const INTERNET_FACING = "internet-facing";
const INTERNET_EGRESS = "internet";
const MIN_AZ_COUNT = 2;
const ELB_LOG_DELIVERY = "elb";
const PREFIX_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const LOAD_BALANCER_KEY = {
  scheme: "scheme",
  subnetGroup: "subnetGroup",
  idleTimeout: "idleTimeout",
  accessLogs: "accessLogs",
  protect: "protect",
} as const satisfies { [K in keyof LoadBalancerSpec]-?: K };
const LOAD_BALANCER_KEYS: readonly string[] = Object.values(LOAD_BALANCER_KEY);

const ACCESS_LOGS_KEY = {
  bucket: "bucket",
  prefix: "prefix",
} as const satisfies { [K in keyof AccessLogsSpec]-?: K };
const ACCESS_LOGS_KEYS: readonly string[] = Object.values(ACCESS_LOGS_KEY);

function parseAccessLogs(value: unknown, path: string, errors: ConfigErrors): AccessLogsSpec | null {
  if (value === undefined || value === null) {
    return null;
  }
  const reader = FieldReader.of(value, path, ACCESS_LOGS_KEYS, errors);
  if (reader === null) {
    return null;
  }
  const prefix = reader.string(ACCESS_LOGS_KEY.prefix);
  if (prefix !== "" && !PREFIX_PATTERN.test(prefix)) {
    errors.add(`${reader.at(ACCESS_LOGS_KEY.prefix)}: 영문 소문자, 숫자, 하이픈만 사용할 수 있습니다.`);
  }
  return { bucket: reader.string(ACCESS_LOGS_KEY.bucket), prefix };
}

export function parseLoadBalancersSpec(value: unknown, path = "loadBalancers"): LoadBalancersSpec {
  const errors = new ConfigErrors();
  const specs: LoadBalancersSpec = {};
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    const reader = FieldReader.of(entry, `${path}.${name}`, LOAD_BALANCER_KEYS, errors);
    if (reader === null || !isFields(entry)) {
      continue;
    }
    specs[name] = {
      scheme: reader.oneOf(LOAD_BALANCER_KEY.scheme, LOAD_BALANCER_SCHEMES),
      subnetGroup: reader.string(LOAD_BALANCER_KEY.subnetGroup),
      idleTimeout: reader.integer(LOAD_BALANCER_KEY.idleTimeout, IDLE_TIMEOUT),
      accessLogs: parseAccessLogs(entry[LOAD_BALANCER_KEY.accessLogs], reader.at(LOAD_BALANCER_KEY.accessLogs), errors),
      protect: reader.boolean(LOAD_BALANCER_KEY.protect, DEFAULT_PROTECT),
    };
  }
  errors.throwIfAny(ERROR_TITLE);
  return specs;
}

function validateSubnetGroup(spec: LoadBalancerSpec, network: NetworkSpec, at: string, errors: ConfigErrors): void {
  const group = network.subnetGroups.find((g) => g.name === spec.subnetGroup);
  if (group === undefined) {
    errors.add(`${at}: ${spec.subnetGroup} 서브넷 그룹이 없습니다.`);
    return;
  }
  if (spec.scheme === INTERNET_FACING && group.egress !== INTERNET_EGRESS) {
    errors.add(`${at}: ${INTERNET_FACING} 로드 밸런서는 egress가 ${INTERNET_EGRESS}인 서브넷 그룹에만 배치할 수 있습니다.`);
  }
  if (new Set(group.subnets.map((s) => s.az)).size < MIN_AZ_COUNT) {
    errors.add(`${at}: 서로 다른 AZ 의 서브넷이 ${MIN_AZ_COUNT}개 이상 있어야 합니다.`);
  }
}

function validateAccessLogs(accessLogs: AccessLogsSpec, buckets: BucketsSpec, at: string, errors: ConfigErrors): void {
  const bucket = buckets[accessLogs.bucket];
  if (bucket === undefined) {
    errors.add(`${at}: ${accessLogs.bucket} 버킷이 없습니다.`);
    return;
  }
  if (bucket.logDelivery !== ELB_LOG_DELIVERY) {
    errors.add(`${at}: ${accessLogs.bucket} 버킷은 logDelivery가 ${ELB_LOG_DELIVERY}여야 합니다.`);
  }
}

export function validateLoadBalancersSpec(
  specs: LoadBalancersSpec,
  network: NetworkSpec,
  buckets: BucketsSpec,
  path = "loadBalancers",
): void {
  const errors = new ConfigErrors();
  for (const [name, spec] of Object.entries(specs)) {
    validateSubnetGroup(spec, network, `${path}.${name}.${LOAD_BALANCER_KEY.subnetGroup}`, errors);
    if (spec.accessLogs !== null) {
      const at = `${path}.${name}.${LOAD_BALANCER_KEY.accessLogs}.${ACCESS_LOGS_KEY.bucket}`;
      validateAccessLogs(spec.accessLogs, buckets, at, errors);
    }
  }
  errors.throwIfAny(ERROR_TITLE);
}
