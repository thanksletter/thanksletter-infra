// ALB access logs를 버킷에 쓰는 리전별 ELB 계정 ID
// https://docs.aws.amazon.com/elasticloadbalancing/latest/application/enable-access-logging.html
const ELB_ACCOUNT_IDS: Readonly<Record<string, string>> = {
  "ap-northeast-2": "600734575887",
};

export function elbAccountId(region: string): string {
  const accountId = ELB_ACCOUNT_IDS[region];
  if (accountId === undefined) {
    throw new Error(`${region} 리전의 ELB 로그 전송 계정이 등록되어 있지 않습니다.`);
  }
  return accountId;
}
