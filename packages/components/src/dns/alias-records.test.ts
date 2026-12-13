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
    "thanksletter-app",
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
  };

  it("공개 호스팅 영역을 영역 이름으로 조회한다.", async () => {
    const { zoneQueries } = await createRecords("zone", args);

    assert.deepEqual(zoneQueries, [{ name: "thanksletter.com", privateZone: false }]);
  });

  it("도메인마다 ALB 를 가리키는 A 별칭 레코드를 만든다.", async () => {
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
});
