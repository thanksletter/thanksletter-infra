import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import type { DatabaseSpec } from "./spec";
import { parameterGroupFamily } from "./validate";

const ENGINE = "mysql";
const STORAGE_TYPE = "gp3";
const TCP_PROTOCOL = "tcp";
const FINAL_SNAPSHOT_SUFFIX = "-final";
const LOG_GROUP_PREFIX = "/aws/rds/instance/";

export function databaseLogGroupName(identifier: string, logExport: string): string {
  return `${LOG_GROUP_PREFIX}${identifier}/${logExport}`;
}

export function parameterGroupName(identifier: string, family: string): string {
  return `${identifier}-${family.replace(".", "-")}`;
}

export interface DatabaseArgs extends Omit<DatabaseSpec, "subnetGroup" | "clients"> {
  identifier: string;
  vpcId: pulumi.Input<string>;
  subnetIds: pulumi.Input<string>[];
  clientSecurityGroupIds: pulumi.Input<string>[];
  port: pulumi.Input<number>;
  masterUsername: pulumi.Input<string>;
  backupWindow: pulumi.Input<string>;
  maintenanceWindow: pulumi.Input<string>;
}

export class Database extends pulumi.ComponentResource {
  static readonly TYPE = "thanksletter:database:Database";

  readonly subnetGroup: aws.rds.SubnetGroup;
  readonly parameterGroup: aws.rds.ParameterGroup;
  readonly logGroups: aws.cloudwatch.LogGroup[];
  readonly securityGroup: aws.ec2.SecurityGroup;
  readonly ingressRules: aws.vpc.SecurityGroupIngressRule[];
  readonly instance: aws.rds.Instance;
  readonly endpoint: pulumi.Output<string>;
  readonly masterUserSecretArn: pulumi.Output<string>;

  constructor(name: string, args: DatabaseArgs, opts?: pulumi.ComponentResourceOptions) {
    super(Database.TYPE, name, {}, opts);
    const child = { parent: this };

    this.subnetGroup = new aws.rds.SubnetGroup(
      `${name}-subnets`,
      {
        name: args.identifier,
        subnetIds: args.subnetIds,
        tags: { Name: args.identifier },
      },
      child,
    );

    const family = parameterGroupFamily(args.engineVersion);
    this.parameterGroup = new aws.rds.ParameterGroup(
      `${name}-params`,
      {
        name: parameterGroupName(args.identifier, family),
        family,
        parameters: Object.entries(args.parameters).map(([parameterName, value]) => ({ name: parameterName, value })),
        tags: { Name: args.identifier },
      },
      child,
    );

    this.logGroups = args.logExports.map(
      (logExport) =>
        new aws.cloudwatch.LogGroup(
          `${name}-logs-${logExport}`,
          {
            name: databaseLogGroupName(args.identifier, logExport),
            retentionInDays: args.logRetentionDays,
            tags: { Name: args.identifier },
          },
          { parent: this, protect: args.protect },
        ),
    );

    this.securityGroup = new aws.ec2.SecurityGroup(
      `${name}-sg`,
      {
        vpcId: args.vpcId,
        description: `${args.identifier} database`,
        tags: { Name: `${args.identifier}-sg` },
      },
      child,
    );
    this.ingressRules = args.clientSecurityGroupIds.map(
      (clientSecurityGroupId, index) =>
        new aws.vpc.SecurityGroupIngressRule(
          `${name}-sg-in-${index}`,
          {
            securityGroupId: this.securityGroup.id,
            referencedSecurityGroupId: clientSecurityGroupId,
            ipProtocol: TCP_PROTOCOL,
            fromPort: args.port,
            toPort: args.port,
          },
          child,
        ),
    );

    this.instance = new aws.rds.Instance(
      name,
      {
        identifier: args.identifier,
        engine: ENGINE,
        engineVersion: args.engineVersion,
        instanceClass: args.instanceClass,
        allocatedStorage: args.allocatedStorage,
        maxAllocatedStorage: args.maxAllocatedStorage,
        storageType: STORAGE_TYPE,
        storageEncrypted: true,
        port: args.port,
        username: args.masterUsername,
        manageMasterUserPassword: true,
        dbSubnetGroupName: this.subnetGroup.name,
        parameterGroupName: this.parameterGroup.name,
        vpcSecurityGroupIds: [this.securityGroup.id],
        publiclyAccessible: false,
        multiAz: false,
        backupRetentionPeriod: args.backupRetentionDays,
        enabledCloudwatchLogsExports: args.logExports,
        backupWindow: args.backupWindow,
        maintenanceWindow: args.maintenanceWindow,
        autoMinorVersionUpgrade: true,
        copyTagsToSnapshot: true,
        deletionProtection: args.protect,
        skipFinalSnapshot: false,
        finalSnapshotIdentifier: `${args.identifier}${FINAL_SNAPSHOT_SUFFIX}`,
        tags: { Name: args.identifier },
      },
      { parent: this, protect: args.protect, dependsOn: this.logGroups },
    );

    this.endpoint = this.instance.address;
    this.masterUserSecretArn = this.instance.masterUserSecrets.apply((secrets) => secrets?.[0]?.secretArn ?? "");
    this.registerOutputs({ endpoint: this.endpoint, masterUserSecretArn: this.masterUserSecretArn });
  }
}
