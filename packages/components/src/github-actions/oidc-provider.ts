import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

export const GITHUB_OIDC_HOST = "token.actions.githubusercontent.com";
export const GITHUB_OIDC_AUDIENCE = "sts.amazonaws.com";

export interface GithubOidcProviderArgs {
  protect: boolean;
}

export class GithubOidcProvider extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:githubActions:OidcProvider";

  readonly provider: aws.iam.OpenIdConnectProvider;
  readonly arn: pulumi.Output<string>;

  constructor(name: string, args: GithubOidcProviderArgs, opts?: pulumi.ComponentResourceOptions) {
    super(GithubOidcProvider.TYPE, name, {}, opts);

    const provider = new aws.iam.OpenIdConnectProvider(
      name,
      {
        url: `https://${GITHUB_OIDC_HOST}`,
        clientIdLists: [GITHUB_OIDC_AUDIENCE],
        tags: { Name: name },
      },
      { parent: this, protect: args.protect },
    );

    this.provider = provider;
    this.arn = provider.arn;
    this.registerOutputs({ arn: this.arn });
  }
}
