export interface DnsSpec {
  zoneName: string;
  loadBalancer: string;
  distribution: string | null;
  records: string[];
  redirects: string[];
}
