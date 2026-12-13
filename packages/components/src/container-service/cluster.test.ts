import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { mockArn, usePulumiMocks, valueOf } from "../pulumi-mocks";
import { Cluster } from "./cluster";

describe("ECS 클러스터", () => {
  before(usePulumiMocks);

  it("지정한 이름으로 클러스터를 생성한다.", async () => {
    const cluster = new Cluster("cluster-name", { clusterName: "thanksletter-cluster", containerInsights: false });

    const name = await valueOf(cluster.clusterName);

    assert.equal(name, "thanksletter-cluster");
  });

  it("클러스터 ARN을 반환한다.", async () => {
    const cluster = new Cluster("cluster-arn", { clusterName: "thanksletter-cluster", containerInsights: false });

    const arn = await valueOf(cluster.arn);

    assert.equal(arn, mockArn("cluster-arn"));
  });

  describe("Container Insights를 비활성화하면", () => {
    it("상세 지표를 수집하지 않는다.", async () => {
      const cluster = new Cluster("insights-off", { clusterName: "thanksletter-cluster", containerInsights: false });

      const settings = await valueOf(cluster.cluster.settings);

      assert.deepEqual(settings, [{ name: "containerInsights", value: "disabled" }]);
    });
  });

  describe("Container Insights를 활성화하면", () => {
    it("상세 지표를 수집한다.", async () => {
      const cluster = new Cluster("insights-on", { clusterName: "thanksletter-cluster", containerInsights: true });

      const settings = await valueOf(cluster.cluster.settings);

      assert.deepEqual(settings, [{ name: "containerInsights", value: "enabled" }]);
    });
  });
});
