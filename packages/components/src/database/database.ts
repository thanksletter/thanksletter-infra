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

  readonly endpoint: pulumi.Output<string>;
  readonly masterUserSecretArn: pulumi.Output<string>;
  readonly resourceId: pulumi.Output<string>;

  constructor(name: string, args: DatabaseArgs, opts?: pulumi.ComponentResourceOptions) {
    super(Database.TYPE, name, {}, opts);
    const child = { parent: this };

    const subnetGroup = new aws.rds.SubnetGroup(
      `${name}-subnets`,
      {
        name: args.identifier,
        subnetIds: args.subnetIds,
        tags: { Name: args.identifier },
      },
      child,
    );

    const family = parameterGroupFamily(args.engineVersion);
    const parameterGroup = new aws.rds.ParameterGroup(
      `${name}-params`,
      {
        name: parameterGroupName(args.identifier, family),
        family,
        parameters: Object.entries(args.parameters).map(([parameterName, value]) => ({ name: parameterName, value })),
        tags: { Name: args.identifier },
      },
      child,
    );

    const logGroups = args.logExports.map(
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

    const securityGroup = new aws.ec2.SecurityGroup(
      `${name}-sg`,
      {
        vpcId: args.vpcId,
        description: `${args.identifier} database`,
        tags: { Name: `${args.identifier}-sg` },
      },
      child,
    );
    args.clientSecurityGroupIds.forEach((clientSecurityGroupId, index) => {
      new aws.vpc.SecurityGroupIngressRule(
        `${name}-sg-in-${index}`,
        {
          securityGroupId: securityGroup.id,
          referencedSecurityGroupId: clientSecurityGroupId,
          ipProtocol: TCP_PROTOCOL,
          fromPort: args.port,
          toPort: args.port,
        },
        child,
      );
      new aws.vpc.SecurityGroupEgressRule(
        `${name}-client-out-${index}`,
        {
          securityGroupId: clientSecurityGroupId,
          referencedSecurityGroupId: securityGroup.id,
          ipProtocol: TCP_PROTOCOL,
          fromPort: args.port,
          toPort: args.port,
        },
        child,
      );
    });

    const instance = new aws.rds.Instance(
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
        dbSubnetGroupName: subnetGroup.name,
        parameterGroupName: parameterGroup.name,
        vpcSecurityGroupIds: [securityGroup.id],
        publiclyAccessible: false,
        multiAz: false,
        backupRetentionPeriod: args.backupRetentionDays,
        enabledCloudwatchLogsExports: args.logExports,
        backupWindow: args.backupWindow,
        maintenanceWindow: args.maintenanceWindow,
        iamDatabaseAuthenticationEnabled: args.iamAuthentication,
        applyImmediately: args.applyImmediately,
        autoMinorVersionUpgrade: true,
        copyTagsToSnapshot: true,
        deletionProtection: args.protect,
        skipFinalSnapshot: false,
        finalSnapshotIdentifier: `${args.identifier}${FINAL_SNAPSHOT_SUFFIX}`,
        tags: { Name: args.identifier },
      },
      { parent: this, protect: args.protect, dependsOn: logGroups },
    );

    this.endpoint = instance.address;
    this.resourceId = instance.resourceId;
    this.masterUserSecretArn = instance.masterUserSecrets.apply((secrets) => secrets?.[0]?.secretArn ?? "");
    this.registerOutputs({ endpoint: this.endpoint, masterUserSecretArn: this.masterUserSecretArn });
  }
}
