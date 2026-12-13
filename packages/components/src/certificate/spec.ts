export interface CertificateSpec {
  zoneName: string;
  domainName: string;
  subjectAlternativeNames: string[];
  protect?: boolean;
}
