import type { NetworkSpec } from "../network";
import { ConfigErrors, FieldReader } from "../validation";
import type { LoadBalancerSpec } from "./spec";

const ERROR_TITLE = "로드 밸런서 설정이 올바르지 않습니다";
const IDLE_TIMEOUT = { min: 1, max: 4000, fallback: 60 };
const DEFAULT_PROTECT = false;
const INTERNET_EGRESS = "internet";
const MIN_AZ_COUNT = 2;

const LOAD_BALANCER_KEY = {
  subnetGroup: "subnetGroup",
  idleTimeout: "idleTimeout",
  protect: "protect",
} as const satisfies { [K in keyof LoadBalancerSpec]-?: K };
const LOAD_BALANCER_KEYS: readonly string[] = Object.values(LOAD_BALANCER_KEY);

export function parseLoadBalancerSpec(value: unknown, path = "loadBalancer"): LoadBalancerSpec {
  const reader = FieldReader.root(value, path, LOAD_BALANCER_KEYS, ERROR_TITLE);
  const spec: LoadBalancerSpec = {
    subnetGroup: reader.string(LOAD_BALANCER_KEY.subnetGroup),
    idleTimeout: reader.integer(LOAD_BALANCER_KEY.idleTimeout, IDLE_TIMEOUT),
    protect: reader.boolean(LOAD_BALANCER_KEY.protect, DEFAULT_PROTECT),
  };
  reader.errors.throwIfAny(ERROR_TITLE);
  return spec;
}

export function validateLoadBalancerSpec(
  spec: LoadBalancerSpec,
  network: NetworkSpec,
  path = "loadBalancer",
): void {
  const at = `${path}.${LOAD_BALANCER_KEY.subnetGroup}`;
  const errors = new ConfigErrors();
  const group = network.subnetGroups.find((g) => g.name === spec.subnetGroup);
  if (group === undefined) {
    errors.add(`${at}: ${spec.subnetGroup} 서브넷 그룹이 없습니다.`);
  } else {
    if (group.egress !== INTERNET_EGRESS) {
      errors.add(`${at}: egress 가 ${INTERNET_EGRESS} 인 서브넷 그룹이어야 합니다.`);
    }
    if (new Set(group.subnets.map((s) => s.az)).size < MIN_AZ_COUNT) {
      errors.add(`${at}: 서로 다른 AZ 의 서브넷이 ${MIN_AZ_COUNT}개 이상 있어야 합니다.`);
    }
  }
  errors.throwIfAny(ERROR_TITLE);
}
