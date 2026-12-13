import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as pulumi from "@pulumi/pulumi";
import { Certificate, type CertificateArgs } from "./certificate";

const ACM_CERTIFICATE_TYPE = "aws:acm/certificate:Certificate";
const ROUTE53_RECORD_TYPE = "aws:route53/record:Record";
const ACM_CERTIFICATE_VALIDATION_TYPE = "aws:acm/certificateValidation:CertificateValidation";
const ROUTE53_GET_ZONE_TOKEN = "aws:route53/getZone:getZone";
const ZONE_ID = "ZONE123";
const CERTIFICATE_ARN =
  "arn:aws:acm:ap-northeast-2:000000000000:certificate/00000000-0000-0000-0000-000000000000";

interface ValidationOption {
  domainName: string;
  resourceRecordName: string;
  resourceRecordType: string;
  resourceRecordValue: string;
}

interface Created {
  certificates: Record<string, unknown>[];
  records: Record<string, unknown>[];
  validations: Record<string, unknown>[];
  zoneQueries: Record<string, unknown>[];
}

function validationOption(domainName: string): ValidationOption {
  const base = domainName.startsWith("*.") ? domainName.slice(2) : domainName;
  return {
    domainName,
    resourceRecordName: `_token.${base}.`,
    resourceRecordType: "CNAME",
    resourceRecordValue: `_value.${base}.acm-validations.aws.`,
  };
}

async function createCertificate(
  name: string,
  args: CertificateArgs,
): Promise<{ certificateArn: string; created: Created }> {
  const created: Created = { certificates: [], records: [], validations: [], zoneQueries: [] };

  await pulumi.runtime.setMocks(
    {
      newResource(resource) {
        const inputs: Record<string, unknown> = resource.inputs;
        switch (resource.type) {
          case Certificate.TYPE:
            return { id: undefined, state: inputs };
          case ACM_CERTIFICATE_TYPE: {
            created.certificates.push(inputs);
            const requested: unknown[] = [inputs.domainName];
            if (Array.isArray(inputs.subjectAlternativeNames)) {
              requested.push(...inputs.subjectAlternativeNames);
            }
            const domains = requested.filter((domain) => typeof domain === "string");
            return {
              id: `${resource.name}-id`,
              state: {
                ...inputs,
                arn: CERTIFICATE_ARN,
                domainValidationOptions: domains.map(validationOption),
              },
            };
          }
          case ROUTE53_RECORD_TYPE:
            created.records.push(inputs);
            return { id: `${resource.name}-id`, state: { ...inputs, fqdn: inputs.name } };
          case ACM_CERTIFICATE_VALIDATION_TYPE:
            created.validations.push(inputs);
            return { id: `${resource.name}-id`, state: inputs };
          default:
            throw new Error(`예상하지 않은 리소스가 생성되었습니다: ${resource.type}`);
        }
      },
      call(call) {
        if (call.token !== ROUTE53_GET_ZONE_TOKEN) {
          throw new Error(`예상하지 않은 조회가 실행되었습니다: ${call.token}`);
        }
        created.zoneQueries.push(call.inputs);
        return { zoneId: ZONE_ID, name: call.inputs.name, privateZone: false };
      },
    },
    "thanksletter",
    "main",
    false,
  );

  const certificate = new Certificate(name, args);
  const outputs = await pulumi.runtime.serializeProperties(name, {
    certificateArn: certificate.certificateArn,
  });
  return { certificateArn: outputs.certificateArn, created };
}

describe("인증서 컴포넌트", () => {
  describe("도메인과 와일드카드 도메인이면", () => {
    const args: CertificateArgs = {
      zoneName: "thanksletter.com",
      domainName: "thanksletter.com",
      subjectAlternativeNames: ["*.thanksletter.com"],
      protect: false,
      createValidationRecords: true,
    };

    it("공개 호스팅 영역을 영역 이름으로 조회한다.", async () => {
      const { created } = await createCertificate("wildcard-zone", args);

      assert.deepEqual(created.zoneQueries, [{ name: "thanksletter.com", privateZone: false }]);
    });

    it("두 도메인을 포함한 인증서를 DNS 방식으로 요청한다.", async () => {
      const { created } = await createCertificate("wildcard-request", args);

      assert.equal(created.certificates.length, 1);
      assert.equal(created.certificates[0].domainName, "thanksletter.com");
      assert.deepEqual(created.certificates[0].subjectAlternativeNames, ["*.thanksletter.com"]);
      assert.equal(created.certificates[0].validationMethod, "DNS");
    });

    it("검증 레코드 하나를 공유한다.", async () => {
      const { created } = await createCertificate("wildcard-record", args);
      const option = validationOption("thanksletter.com");

      assert.deepEqual(created.records, [
        {
          zoneId: ZONE_ID,
          name: option.resourceRecordName,
          type: option.resourceRecordType,
          records: [option.resourceRecordValue],
          ttl: 300,
        },
      ]);
    });

    it("검증 레코드가 반영된 뒤 발급된 인증서 ARN을 출력한다.", async () => {
      const { certificateArn, created } = await createCertificate("wildcard-validation", args);

      assert.deepEqual(created.validations, [
        {
          certificateArn: CERTIFICATE_ARN,
          validationRecordFqdns: [validationOption("thanksletter.com").resourceRecordName],
        },
      ]);
      assert.equal(certificateArn, CERTIFICATE_ARN);
    });
  });

  describe("별도 서브도메인이 함께 있으면", () => {
    const args: CertificateArgs = {
      zoneName: "thanksletter.com",
      domainName: "thanksletter.com",
      subjectAlternativeNames: ["*.thanksletter.com", "api.dev.thanksletter.com"],
      protect: false,
      createValidationRecords: true,
    };

    it("도메인별 검증 값으로 레코드를 생성한다.", async () => {
      const { created } = await createCertificate("subdomain-record", args);

      assert.deepEqual(
        created.records.map((record) => [record.name, record.records]),
        ["thanksletter.com", "api.dev.thanksletter.com"].map((domain) => {
          const option = validationOption(domain);
          return [option.resourceRecordName, [option.resourceRecordValue]];
        }),
      );
    });

    it("추가 도메인을 모두 포함하여 인증서를 요청한다.", async () => {
      const { created } = await createCertificate("subdomain-request", args);

      assert.deepEqual(created.certificates[0].subjectAlternativeNames, [
        "*.thanksletter.com",
        "api.dev.thanksletter.com",
      ]);
    });

    it("모든 검증 레코드가 반영될 때까지 대기한다.", async () => {
      const { created } = await createCertificate("subdomain-validation", args);

      assert.deepEqual(created.validations[0].validationRecordFqdns, [
        validationOption("thanksletter.com").resourceRecordName,
        validationOption("api.dev.thanksletter.com").resourceRecordName,
      ]);
    });
  });

  describe("주 도메인이 영역의 서브도메인이면", () => {
    it("주 도메인이 아니라 영역 이름으로 호스팅 영역을 조회한다.", async () => {
      const { created } = await createCertificate("subdomain-zone", {
        zoneName: "thanksletter.com",
        domainName: "api.thanksletter.com",
        subjectAlternativeNames: [],
        protect: false,
        createValidationRecords: true,
      });

      assert.deepEqual(created.zoneQueries, [{ name: "thanksletter.com", privateZone: false }]);
      assert.equal(created.certificates[0].domainName, "api.thanksletter.com");
    });
  });

  describe("검증 레코드를 다시 만들지 않도록 지정하면", () => {
    const args: CertificateArgs = {
      zoneName: "thanksletter.com",
      domainName: "thanksletter.com",
      subjectAlternativeNames: ["*.thanksletter.com"],
      protect: false,
      createValidationRecords: false,
    };

    it("검증 레코드를 생성하지 않는다.", async () => {
      const { created } = await createCertificate("reuse-records", args);

      assert.equal(created.records.length, 0);
    });

    it("기존 레코드로 검증되기를 기다린다.", async () => {
      const { created } = await createCertificate("reuse-validation", args);

      assert.equal(created.validations[0].validationRecordFqdns, undefined);
    });
  });
});
