import BasePage from '@pages/base.page';
import { Timeouts } from '@helpers/timeouts';
import { expect } from '@playwright/test';

export type RemoteInstanceType =
  'external' | 'haproxy' | 'mongodb' | 'mysql' | 'postgresql' | 'proxysql' | 'valkey';

type RadioGroup =
  'autoDiscoveryOptions' | 'metricsParameters' | 'rdsAuthMode' | 'scheme' | 'tablestatOptions' | 'tracking';

export interface RemoteInstanceFields {
  availabilityZone?: string;
  cluster?: string;
  customLabels?: string;
  database?: string;
  environment?: string;
  host: string;
  metricsPath?: string;
  password?: string;
  port?: string;
  region?: string;
  replicationSet?: string;
  serviceName: string;
  username?: string;
}

export default class AddInstancePage extends BasePage {
  url = 'pmm-ui/add-instance';
  urlErrors = {
    invalid: 'Invalid URL string',
    query: 'Query parameters are not supported in the endpoint',
  };
  requiredField = 'Required field';
  titles = { mysql: 'Configuring MySQL service', selection: 'Select service type' };
  builders = {
    discoveredInstance: (instanceId: string) =>
      this.page
        .getByTestId('discovered-instances')
        .getByRole('row')
        .filter({ has: this.page.getByRole('cell', { exact: true, name: instanceId }) })
        .getByRole('button', { name: 'Start monitoring' }),
    // The add-service form's helper text has no test id; only its input does.
    fieldError: (inputTestId: string) =>
      this.page
        .locator('.MuiFormControl-root')
        .filter({ has: this.page.getByTestId(inputTestId) })
        .locator('.MuiFormHelperText-root.Mui-error'),
    fieldLabel: (inputTestId: string) =>
      this.page
        .locator('.MuiFormControl-root')
        .filter({ has: this.page.getByTestId(inputTestId) })
        .locator('label'),
    instanceType: (instanceType: RemoteInstanceType) => this.page.getByTestId(`${instanceType}-instance`),
    nodeOption: (nodeName: string) => this.page.getByRole('option', { exact: true, name: nodeName }),
    popUp: (message: string) => this.page.getByRole('alert').filter({ hasText: message }),
    // Radio test ids repeat across groups (several "enabled" or "custom"), so a radio is found by its group.
    radio: (group: RadioGroup, label: string) =>
      this.page
        .locator(`input[name="radio-group-${group}"]`)
        .and(this.page.getByRole('radio', { exact: true, name: label })),
    switchInput: (name: string) => this.page.getByTestId(`switch-input-${name}-label`).locator('input'),
    title: (title: string) => this.page.getByRole('heading', { exact: true, name: title }),
  };
  buttons = {
    addService: this.page.getByTestId('add-service-submit'),
    azure: this.page.getByTestId('azure-instance'),
    disableBasicMetrics: this.builders.switchInput('disable-basic-metrics'),
    disableEnhancedMetrics: this.builders.switchInput('disable-enhanced-metrics'),
    disableQueryExamples: this.builders.switchInput('disable-query-examples'),
    discover: this.page.getByRole('button', { exact: true, name: 'Discover' }),
    https: this.builders.radio('scheme', 'HTTPS'),
    mongodbProfiler: this.builders.switchInput('qan-mongodb-profiler'),
    mysql: this.page.getByTestId('mysql-instance'),
    parseFromUrl: this.builders.radio('metricsParameters', 'Parse from URL string'),
    pgStatStatements: this.builders.radio('tracking', 'PG Stat Statements'),
    rds: this.page.getByTestId('rds-instance'),
    serverIdentity: this.builders.radio('rdsAuthMode', "PMM Server's identity"),
    setManually: this.builders.radio('metricsParameters', 'Set manually'),
    skipConnectionCheck: this.builders.switchInput('skip-connection-check'),
    skipTlsVerify: this.builders.switchInput('tls-skip-verify'),
    useTls: this.builders.switchInput('tls'),
  };
  elements = {
    disableCollectorsLabel: this.builders.fieldLabel('text-input-disable-collectors'),
    http: this.builders.radio('scheme', 'HTTP'),
    nodes: this.page.getByTestId('select-node-id-button'),
    pgStatMonitor: this.builders.radio('tracking', 'PG Stat Monitor'),
    rdsHeading: this.page.getByTestId('rds-instance').getByRole('heading'),
    serverDiscoveryFailed: this.page.getByTestId('rds-server-discovery-failed'),
    unauthorized: this.page.getByTestId('unauthorized'),
  };
  inputs = {
    accessKey: this.page.getByTestId('text-input-aws-access-key'),
    autoDiscoveryLimit: this.page.getByTestId('text-input-auto-discovery-limit'),
    availabilityZone: this.page.getByTestId('text-input-az'),
    azureClientId: this.page.getByTestId('text-input-azure-client-id'),
    azureClientSecret: this.page.getByTestId('text-input-azure-client-secret'),
    azureSubscriptionId: this.page.getByTestId('text-input-azure-subscription-id'),
    azureTenantId: this.page.getByTestId('text-input-azure-tenant-id'),
    cluster: this.page.getByTestId('text-input-cluster'),
    connectionTimeout: this.page.getByTestId('text-input-connection-timeout'),
    customLabels: this.page.getByTestId('text-input-custom-labels'),
    database: this.page.getByTestId('text-input-database'),
    disableCollectors: this.page.getByTestId('text-input-disable-collectors'),
    environment: this.page.getByTestId('text-input-environment'),
    extraDsnParams: this.page.getByTestId('text-input-extra-dsn-params'),
    host: this.page.getByTestId('text-input-address'),
    instanceId: this.page.getByTestId('text-input-instance-id'),
    maxQueryLength: this.page.getByTestId('text-input-max-query-length'),
    metricsPath: this.page.getByTestId('text-input-metrics-path'),
    password: this.page.getByTestId('text-input-password'),
    port: this.page.getByTestId('text-input-port'),
    region: this.page.getByTestId('text-input-region'),
    replicationSet: this.page.getByTestId('text-input-replication-set'),
    secretKey: this.page.getByTestId('text-input-aws-secret-key'),
    serviceName: this.page.getByTestId('text-input-service-name'),
    tablestatsGroupTableLimit: this.page.getByTestId('text-input-tablestats-group-table-limit'),
    tlsCa: this.page.getByTestId('text-input-tls-ca'),
    tlsCert: this.page.getByTestId('text-input-tls-cert'),
    tlsCertificateFilePassword: this.page.getByTestId('text-input-tls-certificate-key-file-password'),
    tlsCertificateKey: this.page.getByTestId('text-input-tls-certificate-key'),
    tlsKey: this.page.getByTestId('text-input-tls-key'),
    url: this.page.getByTestId('text-input-url'),
    username: this.page.getByTestId('text-input-username'),
  };
  messages = {
    disableCollectorsError: this.builders.fieldError('text-input-disable-collectors'),
    hostRequired: this.builders.fieldError('text-input-address').filter({ hasText: this.requiredField }),
    maxQueryLengthError: this.builders.fieldError('text-input-max-query-length'),
    passwordError: this.builders.fieldError('text-input-password'),
    passwordRequired: this.builders.fieldError('text-input-password').filter({ hasText: this.requiredField }),
    urlError: this.builders.fieldError('text-input-url'),
    usernameRequired: this.builders.fieldError('text-input-username').filter({ hasText: this.requiredField }),
  };

  addRemoteTlsMongodb = async (
    serviceName: string,
    host: string,
    certificates: { ca: string; key: string },
  ) => {
    await this.fillRemoteDatabase('mongodb', 'pmm-server', {
      cluster: 'mongodb_remote_cluster',
      environment: 'mongodb_remote_cluster',
      host,
      port: '27017',
      serviceName,
    });
    await this.verifyTlsFieldsHidden([
      this.inputs.tlsCa,
      this.inputs.tlsCertificateFilePassword,
      this.inputs.tlsCertificateKey,
    ]);
    await this.enableTlsWithoutVerification();
    await this.inputs.tlsCa.fill(certificates.ca, { timeout: Timeouts.THIRTY_SECONDS });
    await this.inputs.tlsCertificateKey.fill(certificates.key);
    await this.configureRemoteInstance('mongodb');
  };

  addRemoteTlsMysql = async (
    serviceName: string,
    host: string,
    certificates: { ca: string; cert: string; key: string },
  ) => {
    await this.fillRemoteDatabase('mysql', 'pmm-server', {
      cluster: 'mysql_remote_cluster',
      environment: 'mysql_remote_cluster',
      host,
      password: 'pmm',
      port: '3306',
      serviceName,
      username: 'pmm',
    });
    await this.verifyTlsFieldsHidden();
    await this.fillTlsCertificates(certificates);
    await this.configureRemoteInstance('mysql');
  };

  addService = async () => {
    const [response] = await Promise.all([
      this.page.waitForResponse(
        (response) =>
          response.url().includes('v1/management/services') && response.request().method() === 'POST',
      ),
      this.buttons.addService.click({ timeout: Timeouts.THIRTY_SECONDS }),
    ]);

    return response;
  };

  configureRemoteInstance = async (instanceType: RemoteInstanceType) => {
    if (instanceType === 'mongodb') await this.buttons.mongodbProfiler.check();
    if (instanceType === 'postgresql') await this.buttons.pgStatStatements.check();
  };

  discoverAzure = async (credentials: {
    clientId: string;
    clientSecret: string;
    subscriptionId: string;
    tenantId: string;
  }) => {
    await this.buttons.azure.click();
    await this.inputs.azureClientId.fill(credentials.clientId);
    await this.inputs.azureClientSecret.fill(credentials.clientSecret);
    await this.inputs.azureTenantId.fill(credentials.tenantId);
    await this.inputs.azureSubscriptionId.fill(credentials.subscriptionId);
    await this.buttons.discover.click();
  };

  discoverRds = async (accessKey: string, secretKey: string) => {
    await this.buttons.rds.click({ timeout: Timeouts.THIRTY_SECONDS });
    await this.inputs.accessKey.fill(accessKey, { timeout: Timeouts.THIRTY_SECONDS });
    await this.inputs.secretKey.fill(secretKey);
    await this.buttons.discover.click();
  };

  // Skip TLS verification is offered only once TLS is on.
  enableTlsWithoutVerification = async () => {
    await this.buttons.useTls.check();
    await this.buttons.skipTlsVerify.check({ timeout: Timeouts.THIRTY_SECONDS });
  };

  fillDiscoveredInstanceFields = async (
    fields: Required<Pick<RemoteInstanceFields, 'environment' | 'password' | 'serviceName' | 'username'>> &
      Pick<RemoteInstanceFields, 'cluster' | 'replicationSet'>,
  ) => {
    await this.inputs.serviceName.fill(fields.serviceName);
    await this.inputs.username.fill(fields.username);
    await this.inputs.password.fill(fields.password);
    await this.inputs.environment.fill(fields.environment);

    if (fields.cluster) await this.inputs.cluster.fill(fields.cluster);
    if (fields.replicationSet) await this.inputs.replicationSet.fill(fields.replicationSet);
  };

  fillDiscoveredRdsInstance = async (
    awsCredentials: { accessKey: string; secretKey: string },
    fields: Parameters<AddInstancePage['fillRdsInstanceForm']>[0],
  ) => {
    await this.openDiscoveredRdsInstance(awsCredentials, fields.serviceName);
    await this.fillRdsInstanceForm(fields);
  };

  fillRdsInstanceForm = async (
    fields: Parameters<AddInstancePage['fillDiscoveredInstanceFields']>[0] & { tls?: boolean },
  ) => {
    await this.selectNode('pmm-server');

    if (fields.tls) await this.enableTlsWithoutVerification();

    await this.fillDiscoveredInstanceFields(fields);
  };

  fillRemoteDatabase = async (
    instanceType: RemoteInstanceType,
    nodeName: string,
    fields: RemoteInstanceFields,
  ) => {
    await this.builders.instanceType(instanceType).click({ timeout: Timeouts.THIRTY_SECONDS });
    await this.selectNode(nodeName);
    await this.fillRemoteFields(fields);
  };

  fillRemoteFields = async (fields: RemoteInstanceFields) => {
    await this.inputs.host.fill(fields.host, { timeout: Timeouts.ONE_MINUTE });

    if (fields.username) await this.inputs.username.fill(fields.username);
    if (fields.password) await this.inputs.password.fill(fields.password);
    if (fields.port) await this.inputs.port.fill(fields.port);
    if (fields.metricsPath) await this.inputs.metricsPath.fill(fields.metricsPath);

    await this.inputs.serviceName.fill(fields.serviceName);

    if (fields.environment) await this.inputs.environment.fill(fields.environment);
    if (fields.cluster) await this.inputs.cluster.fill(fields.cluster);
    if (fields.database) await this.inputs.database.fill(fields.database);
    if (fields.region) await this.inputs.region.fill(fields.region);
    if (fields.availabilityZone) await this.inputs.availabilityZone.fill(fields.availabilityZone);
    if (fields.customLabels) await this.inputs.customLabels.fill(fields.customLabels);
  };

  fillTlsCertificates = async (certificates: { ca: string; cert: string; key: string }) => {
    await this.enableTlsWithoutVerification();
    await this.inputs.tlsCa.fill(certificates.ca, { timeout: Timeouts.THIRTY_SECONDS });
    await this.inputs.tlsCert.fill(certificates.cert);
    await this.inputs.tlsKey.fill(certificates.key);
  };

  openDiscoveredAzureInstance = async (
    azureCredentials: Parameters<AddInstancePage['discoverAzure']>[0],
    instanceId: string,
  ) => {
    await this.discoverAzure(azureCredentials);
    await this.builders.discoveredInstance(instanceId).click({ timeout: Timeouts.THIRTY_SECONDS });
  };

  openDiscoveredRdsInstance = async (
    awsCredentials: { accessKey: string; secretKey: string },
    instanceId: string,
  ) => {
    await this.discoverRds(awsCredentials.accessKey, awsCredentials.secretKey);
    await this.builders.discoveredInstance(instanceId).click({ timeout: Timeouts.THIRTY_SECONDS });
  };

  // Switching back to manual entry fills the manual fields from the URL.
  parseUrl = async (url: string) => {
    await this.buttons.parseFromUrl.check({ timeout: Timeouts.THIRTY_SECONDS });
    await this.inputs.url.fill(url, { timeout: Timeouts.THIRTY_SECONDS });
    await this.buttons.setManually.check();
  };

  selectNode = async (nodeName: string) => {
    await this.elements.nodes.click({ timeout: Timeouts.ONE_MINUTE });
    await this.builders.nodeOption(nodeName).click({ timeout: Timeouts.THIRTY_SECONDS });
  };

  setAutoDiscoveryLimit = async (limit: string) => {
    await this.builders.radio('autoDiscoveryOptions', 'Custom').check();
    await this.inputs.autoDiscoveryLimit.fill(limit);
  };

  verifyPgStatMonitorIsDefault = async () => {
    await expect(this.elements.pgStatMonitor).toBeChecked();
  };

  verifyRemoteFormFields = async (timeout = Timeouts.THIRTY_SECONDS) => {
    for (const field of [
      this.inputs.host,
      this.inputs.serviceName,
      this.inputs.port,
      this.inputs.username,
      this.inputs.password,
      this.inputs.environment,
      this.inputs.region,
      this.inputs.availabilityZone,
      this.inputs.replicationSet,
      this.inputs.cluster,
      this.inputs.customLabels,
      this.buttons.skipConnectionCheck,
    ]) {
      await expect(field).toBeVisible({ timeout });
    }
  };

  verifyTlsFieldsHidden = async (inputs = [this.inputs.tlsCa, this.inputs.tlsCert, this.inputs.tlsKey]) => {
    for (const input of inputs) {
      await expect(input).toBeHidden();
    }
  };
}
