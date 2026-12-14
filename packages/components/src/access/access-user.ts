import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { AccessUserSecretSpec } from "./spec";

export interface AccessUserArgs {
  userName: string;
  identityStoreId: pulumi.Input<string>;
  groupIds: pulumi.Input<string>[];
  profile: pulumi.Input<AccessUserSecretSpec>;
}

export class AccessUser extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:access:AccessUser";

  readonly user: aws.identitystore.User;
  readonly memberships: aws.identitystore.GroupMembership[];

  constructor(name: string, args: AccessUserArgs, opts?: pulumi.ComponentResourceOptions) {
    super(AccessUser.TYPE, name, {}, opts);
    const child = { parent: this };
    const profile = pulumi.secret(pulumi.output(args.profile));

    this.user = new aws.identitystore.User(
      name,
      {
        identityStoreId: args.identityStoreId,
        userName: args.userName,
        displayName: args.userName,
        name: { givenName: args.userName, familyName: args.userName },
        emails: { primary: true, value: profile.apply((value) => value.email) },
      },
      child,
    );
    this.memberships = args.groupIds.map(
      (groupId, index) =>
        new aws.identitystore.GroupMembership(
          `${name}-group-${index}`,
          {
            identityStoreId: args.identityStoreId,
            groupId,
            memberId: this.user.userId,
          },
          child,
        ),
    );
    this.registerOutputs({ userId: this.user.userId });
  }
}
