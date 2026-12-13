import type { NetworkSpec } from "../network";
import { ConfigErrors, FieldReader, readNamedEntries } from "../validation";
import { LOAD_BALANCER_INGRESSES, LOAD_BALANCER_SCHEMES, type LoadBalancerSpec, type LoadBalancersSpec } from "./spec";

const ERROR_TITLE = "로드 밸런서 설정이 올바르지 않습니다";
const IDLE_TIMEOUT = { min: 1, max: 4000, fallback: 60 };
const DEFAULT_PROTECT = false;
const DEFAULT_INGRESS = "internet";
const INTERNET_FACING = "internet-facing";
const INTERNET_EGRESS = "internet";
const CLOUDFRONT_INGRESS = "cloudfront";
const MIN_AZ_COUNT = 2;

const LOAD_BALANCER_KEY = {
  scheme: "scheme",
  ingress: "ingress",
  subnetGroup: "subnetGroup",
  idleTimeout: "idleTimeout",
  protect: "protect",
} as const satisfies { [K in keyof LoadBalancerSpec]-?: K };
const LOAD_BALANCER_KEYS: readonly string[] = Object.values(LOAD_BALANCER_KEY);

export function parseLoadBalancersSpec(value: unknown, path = "loadBalancers"): LoadBalancersSpec {
  const errors = new ConfigErrors();
  const specs: LoadBalancersSpec = {};
  for (const [name, entry] of readNamedEntries(value, path, errors)) {
    const reader = FieldReader.of(entry, `${path}.${name}`, LOAD_BALANCER_KEYS, errors);
    if (reader === null) {
      continue;
    }
    specs[name] = {
      scheme: reader.oneOf(LOAD_BALANCER_KEY.scheme, LOAD_BALANCER_SCHEMES),
      ingress: reader.has(LOAD_BALANCER_KEY.ingress)
        ? reader.oneOf(LOAD_BALANCER_KEY.ingress, LOAD_BALANCER_INGRESSES)
        : DEFAULT_INGRESS,
      subnetGroup: reader.string(LOAD_BALANCER_KEY.subnetGroup),
      idleTimeout: reader.integer(LOAD_BALANCER_KEY.idleTimeout, IDLE_TIMEOUT),
      protect: reader.boolean(LOAD_BALANCER_KEY.protect, DEFAULT_PROTECT),
    };
  }
  errors.throwIfAny(ERROR_TITLE);
  return specs;
}

export function validateLoadBalancersSpec(
  specs: LoadBalancersSpec,
  network: NetworkSpec,
  path = "loadBalancers",
): void {
  const errors = new ConfigErrors();
  for (const [name, spec] of Object.entries(specs)) {
    const at = `${path}.${name}.${LOAD_BALANCER_KEY.subnetGroup}`;
    const group = network.subnetGroups.find((g) => g.name === spec.subnetGroup);
    if (group === undefined) {
      errors.add(`${at}: ${spec.subnetGroup} 서브넷 그룹이 없습니다.`);
      continue;
    }
    if (spec.ingress === CLOUDFRONT_INGRESS && spec.scheme !== INTERNET_FACING) {
      errors.add(`${path}.${name}.${LOAD_BALANCER_KEY.ingress}: ${CLOUDFRONT_INGRESS} 는 ${INTERNET_FACING} 로드 밸런서에만 지정할 수 있습니다.`);
    }
    if (spec.scheme === INTERNET_FACING && group.egress !== INTERNET_EGRESS) {
      errors.add(`${at}: ${INTERNET_FACING} 로드 밸런서는 egress가 ${INTERNET_EGRESS}인 서브넷 그룹에만 배치할 수 있습니다.`);
    }
    if (new Set(group.subnets.map((s) => s.az)).size < MIN_AZ_COUNT) {
      errors.add(`${at}: 서로 다른 AZ 의 서브넷이 ${MIN_AZ_COUNT}개 이상 있어야 합니다.`);
    }
  }
  errors.throwIfAny(ERROR_TITLE);
}
