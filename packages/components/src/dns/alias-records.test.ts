import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as pulumi from "@pulumi/pulumi";
import { AliasRecords, type AliasRecordsArgs } from "./alias-records";

const ROUTE53_RECORD_TYPE = "aws:route53/record:Record";
const ROUTE53_GET_ZONE_TOKEN = "aws:route53/getZone:getZone";
const ZONE_ID = "ZONE123";

type Inputs = Record<string, unknown>;

async function createRecords(
  name: string,
  args: AliasRecordsArgs,
): Promise<{ fqdns: string[]; records: Inputs[]; zoneQueries: Inputs[] }> {
  const records: Inputs[] = [];
  const zoneQueries: Inputs[] = [];

  await pulumi.runtime.setMocks(
    {
      newResource(resource) {
        const inputs: Inputs = resource.inputs;
        switch (resource.type) {
          case AliasRecords.TYPE:
            return { id: undefined, state: inputs };
          case ROUTE53_RECORD_TYPE:
            records.push(inputs);
            return { id: `${resource.name}-id`, state: { ...inputs, fqdn: inputs.name } };
          default:
            throw new Error(`예상하지 않은 리소스가 생성되었습니다: ${resource.type}`);
        }
      },
      call(call) {
        if (call.token !== ROUTE53_GET_ZONE_TOKEN) {
          throw new Error(`예상하지 않은 조회가 실행되었습니다: ${call.token}`);
        }
        zoneQueries.push(call.inputs);
        return { zoneId: ZONE_ID, name: call.inputs.name, privateZone: false };
      },
    },
    "thanksletter",
    "dev",
    false,
  );

  const aliasRecords = new AliasRecords(name, args);
  const outputs = await pulumi.runtime.serializeProperties(name, { fqdns: aliasRecords.fqdns });
  return { fqdns: outputs.fqdns, records, zoneQueries };
}

describe("별칭 레코드 컴포넌트", () => {
  const args: AliasRecordsArgs = {
    zoneName: "thanksletter.com",
    records: ["dev.thanksletter.com", "dev-api.thanksletter.com"],
    target: { dnsName: "lb.ap-northeast-2.elb.amazonaws.com", zoneId: "ZWKZPGTI48KDX" },
    ipv6: false,
  };

  it("공개 호스팅 영역을 영역 이름으로 조회한다.", async () => {
    const { zoneQueries } = await createRecords("zone", args);

    assert.deepEqual(zoneQueries, [{ name: "thanksletter.com", privateZone: false }]);
  });

  it("도메인마다 ALB를 대상으로 하는 A 별칭 레코드를 생성한다.", async () => {
    const { records, fqdns } = await createRecords("records", args);

    assert.deepEqual(
      records,
      ["dev.thanksletter.com", "dev-api.thanksletter.com"].map((name) => ({
        zoneId: ZONE_ID,
        name,
        type: "A",
        aliases: [
          {
            name: "lb.ap-northeast-2.elb.amazonaws.com",
            zoneId: "ZWKZPGTI48KDX",
            evaluateTargetHealth: true,
          },
        ],
      })),
    );
    assert.deepEqual(fqdns, ["dev.thanksletter.com", "dev-api.thanksletter.com"]);
  });

  describe("IPv6를 활성화하면", () => {
    const ipv6Args: AliasRecordsArgs = {
      ...args,
      target: { dnsName: "d111111abcdef8.cloudfront.net", zoneId: "Z2FDTNDATAQYW2" },
      ipv6: true,
    };

    it("도메인마다 A와 AAAA 별칭 레코드를 생성한다.", async () => {
      const { records } = await createRecords("ipv6-records", ipv6Args);

      assert.deepEqual(
        records.map((record) => [record.name, record.type]),
        [
          ["dev.thanksletter.com", "A"],
          ["dev-api.thanksletter.com", "A"],
          ["dev.thanksletter.com", "AAAA"],
          ["dev-api.thanksletter.com", "AAAA"],
        ],
      );
    });

    it("AAAA 레코드도 같은 대상을 가리킨다.", async () => {
      const { records } = await createRecords("ipv6-target", ipv6Args);

      assert.deepEqual(records[2].aliases, [
        { name: "d111111abcdef8.cloudfront.net", zoneId: "Z2FDTNDATAQYW2", evaluateTargetHealth: true },
      ]);
    });

    it("도메인 이름은 A 레코드 기준으로 한 번씩만 반환한다.", async () => {
      const { fqdns } = await createRecords("ipv6-fqdns", ipv6Args);

      assert.deepEqual(fqdns, ["dev.thanksletter.com", "dev-api.thanksletter.com"]);
    });
  });
});
