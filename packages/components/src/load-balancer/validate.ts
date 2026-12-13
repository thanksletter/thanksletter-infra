import type { NetworkSpec } from "../network";
import type { LoadBalancerSpec } from "./spec";

const MIN_IDLE_TIMEOUT = 1;
const MAX_IDLE_TIMEOUT = 4000;
const INTERNET_EGRESS = "internet";

const LOAD_BALANCER_KEY = {
  subnetGroup: "subnetGroup",
  idleTimeout: "idleTimeout",
  protect: "protect",
} as const satisfies { [K in keyof LoadBalancerSpec]-?: K };
const LOAD_BALANCER_KEYS: readonly string[] = Object.values(LOAD_BALANCER_KEY);

export function parseLoadBalancerSpec(value: unknown, path = "loadBalancer"): LoadBalancerSpec {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${path}: ${LOAD_BALANCER_KEY.subnetGroup} 을 키: 값 형태로 적어야 합니다.`);
  }
  const fields = value as Record<string, unknown>;
  const errors: string[] = [];
  for (const key of Object.keys(fields)) {
    if (!LOAD_BALANCER_KEYS.includes(key)) {
      errors.push(`${path}.${key}: 알 수 없는 설정입니다.`);
    }
  }

  const subnetGroup = fields[LOAD_BALANCER_KEY.subnetGroup];
  if (typeof subnetGroup !== "string" || subnetGroup === "") {
    errors.push(`${path}.${LOAD_BALANCER_KEY.subnetGroup}: 값을 적어야 합니다.`);
  }

  const idleTimeout = fields[LOAD_BALANCER_KEY.idleTimeout];
  if (
    idleTimeout !== undefined &&
    (typeof idleTimeout !== "number" ||
      !Number.isInteger(idleTimeout) ||
      idleTimeout < MIN_IDLE_TIMEOUT ||
      idleTimeout > MAX_IDLE_TIMEOUT)
  ) {
    errors.push(
      `${path}.${LOAD_BALANCER_KEY.idleTimeout}: ${MIN_IDLE_TIMEOUT}~${MAX_IDLE_TIMEOUT} 사이의 정수여야 합니다.`,
    );
  }

  const protect = fields[LOAD_BALANCER_KEY.protect];
  if (protect !== undefined && typeof protect !== "boolean") {
    errors.push(`${path}.${LOAD_BALANCER_KEY.protect}: true 또는 false 여야 합니다.`);
  }

  if (errors.length > 0) {
    throw new Error(formatErrors(errors));
  }
  return {
    subnetGroup: subnetGroup as string,
    ...(idleTimeout === undefined ? {} : { idleTimeout: idleTimeout as number }),
    ...(protect === undefined ? {} : { protect: protect as boolean }),
  };
}

export function validateLoadBalancerSpec(
  spec: LoadBalancerSpec,
  network: NetworkSpec,
  path = "loadBalancer",
): void {
  const group = network.subnetGroups.find((g) => g.name === spec.subnetGroup);
  const errors: string[] = [];
  if (!group) {
    errors.push(`${path}.${LOAD_BALANCER_KEY.subnetGroup}: ${spec.subnetGroup} 서브넷 그룹이 없습니다.`);
  } else {
    if (group.egress !== INTERNET_EGRESS) {
      errors.push(
        `${path}.${LOAD_BALANCER_KEY.subnetGroup}: egress 가 ${INTERNET_EGRESS} 인 서브넷 그룹이어야 합니다.`,
      );
    }
    if (new Set(group.subnets.map((s) => s.az)).size < 2) {
      errors.push(
        `${path}.${LOAD_BALANCER_KEY.subnetGroup}: 서로 다른 AZ 의 서브넷이 두 개 이상 있어야 합니다.`,
      );
    }
  }
  if (errors.length > 0) {
    throw new Error(formatErrors(errors));
  }
}

function formatErrors(errors: string[]): string {
  return `로드 밸런서 설정이 올바르지 않습니다:\n${errors.map((e) => `  - ${e}`).join("\n")}`;
}
