#!/usr/bin/env bash
# Backup diário dos bancos "app" (pedidos) e "n8n" (workflows e credenciais).
#   backup.sh        fica rodando: um por dia, a partir das 3h
#   backup.sh agora  faz um na hora e termina
set -uo pipefail
umask 077
DIAS="${DIAS_DE_BACKUP:-14}"

copiar() {
  local data banco arquivo
  data="$(date +%Y-%m-%d_%H%M%S)"
  for banco in n8n app; do
    arquivo="/backups/$banco-$data.dump"
    # Só ganha o nome final depois de pronto e conferido
    if pg_dump -Fc -d "$banco" -f "$arquivo.tmp" && pg_restore --list "$arquivo.tmp" >/dev/null; then
      mv "$arquivo.tmp" "$arquivo"
    else
      rm -f "$arquivo.tmp"
      echo "ERRO: o backup do banco $banco falhou" >&2
      return 1
    fi
  done
  # Só apaga os antigos depois que o novo deu certo
  find /backups -name '*.dump' -mtime "+$DIAS" -delete
  echo "Backup feito: $data"
}

if [ "${1:-}" = agora ]; then copiar; exit; fi

while true; do
  hoje="$(date +%Y-%m-%d)"
  if ! compgen -G '/backups/app-*.dump' >/dev/null; then
    copiar  # o primeiro sai na hora
  elif [ "$(date +%-H)" -ge 3 ] && ! compgen -G "/backups/app-$hoje*.dump" >/dev/null; then
    copiar
  fi
  sleep 600
done
