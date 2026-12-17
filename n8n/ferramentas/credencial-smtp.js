// Escreve (na saída) a credencial de e-mail (SMTP) dos avisos, com os dados
// SMTP_* do .env. Roda dentro do container do n8n (scripts/n8n-import.ps1).
// Sem SMTP_HOST, sai uma credencial vazia: o n8n só publica um workflow se a
// credencial dele existir, e o aviso por e-mail fica desligado.
const porta = Number(process.env.SMTP_PORTA) || 587;

console.log(JSON.stringify([{
  id: 'emailSmtp0000001',
  name: 'E-mail dos avisos (SMTP)',
  type: 'smtp',
  data: {
    host: process.env.SMTP_HOST ?? '',
    port: porta,
    user: process.env.SMTP_USUARIO ?? '',
    password: process.env.SMTP_SENHA ?? '',
    // 465 já começa criptografado; 587 começa normal e passa a criptografar (STARTTLS)
    secure: porta === 465,
    disableStartTls: false,
  },
}]));
