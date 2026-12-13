import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { mockArn, usePulumiMocks, valueOf } from "../pulumi-mocks";
import { GithubOidcProvider } from "./oidc-provider";

describe("GitHub OIDC 공급자", () => {
  before(usePulumiMocks);

  it("GitHub Actions 토큰 발급 주소로 공급자를 생성한다.", async () => {
    const oidc = new GithubOidcProvider("oidc-url", { protect: false });

    const url = await valueOf(oidc.provider.url);

    assert.equal(url, "https://token.actions.githubusercontent.com");
  });

  it("AWS STS만 토큰 대상으로 허용한다.", async () => {
    const oidc = new GithubOidcProvider("oidc-audience", { protect: false });

    const clientIds = await valueOf(oidc.provider.clientIdLists);

    assert.deepEqual(clientIds, ["sts.amazonaws.com"]);
  });

  it("공급자 ARN을 반환한다.", async () => {
    const oidc = new GithubOidcProvider("oidc-arn", { protect: false });

    const arn = await valueOf(oidc.arn);

    assert.equal(arn, mockArn("oidc-arn"));
  });

  describe("삭제 보호를 활성화하면", () => {
    it("공급자에 삭제 보호를 적용한다.", async () => {
      const protects: (boolean | undefined)[] = [];

      const oidc = new GithubOidcProvider(
        "oidc-protect",
        { protect: true },
        {
          transformations: [
            (resource) => {
              if (resource.type.startsWith("aws:")) {
                protects.push(resource.opts.protect);
              }
              return undefined;
            },
          ],
        },
      );
      await valueOf(oidc.arn);

      assert.deepEqual(protects, [true]);
    });
  });
});
