// Escreve (na saída) a credencial do banco "app" usada pelos workflows.
// A senha vem do .env, pelas variáveis do container. Nada disso vai para o Git.
const env = process.env;

console.log(JSON.stringify([{
  id: 'bancoApp00000001',
  name: 'Banco do atendimento (app)',
  type: 'postgres',
  data: {
    host: env.DB_POSTGRESDB_HOST,
    port: Number(env.DB_POSTGRESDB_PORT),
    database: 'app',
    user: env.DB_POSTGRESDB_USER,
    password: env.DB_POSTGRESDB_PASSWORD,
    ssl: 'disable',
  },
}]));
