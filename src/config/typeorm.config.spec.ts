/** Loads the data source with the given environment; never connects. */
function optionsFor(env: Record<string, string>): any {
  const saved = { ...process.env };
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('DB_')) delete process.env[key];
  }
  Object.assign(process.env, { DB_HOST: 'db.example.test', ...env });
  let options: any;
  jest.isolateModules(() => {
    options = require('./typeorm.config').AppDataSource.options;
  });
  process.env = saved;
  return options;
}

describe('database configuration', () => {
  it('verifies the server certificate in production', () => {
    expect(optionsFor({ NODE_ENV: 'production', DB_SSL_REJECT_UNAUTHORIZED: '', DB_SSL_CA: '' }).ssl).toEqual({
      rejectUnauthorized: true
    });
  });

  it('never changes a deployed or remote schema on startup', () => {
    const on = { DB_SYNCHRONIZE: 'true', DB_SSL_CA: '' };
    expect(optionsFor({ ...on, NODE_ENV: 'production' }).synchronize).toBe(false);
    expect(optionsFor({ ...on, NODE_ENV: 'qa', DB_HOST: 'localhost' }).synchronize).toBe(false);
    expect(optionsFor({ ...on, NODE_ENV: 'development' }).synchronize).toBe(false);
    expect(optionsFor({ ...on, NODE_ENV: 'development', DB_HOST: 'localhost' }).synchronize).toBe(true);
  });

  it('does not log queries when deployed', () => {
    expect(optionsFor({ NODE_ENV: 'production', DB_LOGGING: 'true', DB_SSL_CA: '' }).logging).toEqual(['error']);
  });
});
