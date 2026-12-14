import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import { instanceRoleTrustPolicyDocument } from "../memory";
import type { BastionSpec } from "./spec";

const TCP_PROTOCOL = "tcp";
const HTTPS_PORT = 443;
const ANY_IPV4 = "0.0.0.0/0";
const SSM_POLICY_ARN = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore";
const VOLUME_TYPE = "gp3";
const REQUIRED_TOKENS = "required";
const ENABLED = "enabled";
const IMDS_HOP_LIMIT = 1;
const STANDARD_CPU_CREDITS = "standard";
const STOP_ON_SHUTDOWN = "stop";
const IGNORED_INSTANCE_CHANGES = ["ami"];

export interface BastionArgs extends Omit<BastionSpec, "subnetGroup" | "az" | "databases" | "memories"> {
  name: string;
  amiId: pulumi.Input<string>;
  vpcId: pulumi.Input<string>;
  subnetId: pulumi.Input<string>;
}

export class Bastion extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:bastion:Bastion";

  readonly instance: aws.ec2.Instance;
  readonly role: aws.iam.Role;
  readonly securityGroupId: pulumi.Output<string>;
  readonly instanceArn: pulumi.Output<string>;

  constructor(name: string, args: BastionArgs, opts?: pulumi.ComponentResourceOptions) {
    super(Bastion.TYPE, name, {}, opts);
    const child = { parent: this };

    this.role = new aws.iam.Role(
      `${name}-role`,
      {
        assumeRolePolicy: JSON.stringify(instanceRoleTrustPolicyDocument()),
        tags: { Name: `${args.name}-role` },
      },
      child,
    );
    const ssmAttachment = new aws.iam.RolePolicyAttachment(
      `${name}-ssm`,
      { role: this.role.name, policyArn: SSM_POLICY_ARN },
      child,
    );
    const instanceProfile = new aws.iam.InstanceProfile(
      `${name}-profile`,
      { role: this.role.name, tags: { Name: `${args.name}-profile` } },
      child,
    );

    const securityGroup = new aws.ec2.SecurityGroup(
      `${name}-sg`,
      {
        vpcId: args.vpcId,
        description: `${args.name} bastion`,
        tags: { Name: `${args.name}-sg` },
      },
      child,
    );
    new aws.vpc.SecurityGroupEgressRule(
      `${name}-sg-out-https`,
      {
        securityGroupId: securityGroup.id,
        ipProtocol: TCP_PROTOCOL,
        fromPort: HTTPS_PORT,
        toPort: HTTPS_PORT,
        cidrIpv4: ANY_IPV4,
      },
      child,
    );

    this.instance = new aws.ec2.Instance(
      name,
      {
        ami: args.amiId,
        instanceType: args.instanceType,
        subnetId: args.subnetId,
        vpcSecurityGroupIds: [securityGroup.id],
        iamInstanceProfile: instanceProfile.name,
        associatePublicIpAddress: false,
        metadataOptions: {
          httpEndpoint: ENABLED,
          httpTokens: REQUIRED_TOKENS,
          httpPutResponseHopLimit: IMDS_HOP_LIMIT,
        },
        rootBlockDevice: {
          volumeType: VOLUME_TYPE,
          volumeSize: args.volumeSize,
          encrypted: true,
          deleteOnTermination: true,
          tags: { Name: args.name },
        },
        creditSpecification: { cpuCredits: STANDARD_CPU_CREDITS },
        instanceInitiatedShutdownBehavior: STOP_ON_SHUTDOWN,
        disableApiTermination: args.protect,
        monitoring: false,
        tags: { Name: args.name },
      },
      {
        parent: this,
        protect: args.protect,
        ignoreChanges: IGNORED_INSTANCE_CHANGES,
        dependsOn: [ssmAttachment],
      },
    );

    this.securityGroupId = securityGroup.id;
    this.instanceArn = this.instance.arn;
    this.registerOutputs({
      securityGroupId: this.securityGroupId,
      instanceArn: this.instanceArn,
    });
  }
}
