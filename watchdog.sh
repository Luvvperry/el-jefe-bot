#!/bin/bash
# Watchdog EL JEFE: reinicia o bot se o processo node não estiver rodando.
# O padrão casa só com o processo node ("node dist/src/index.js"), nunca
# com o shell lançador, cujo cmdline termina em echo "launcher done".
cd /home/hatch/workspace/el-jefe-bot || exit 1
if ! pgrep -f "node dist/src/index\.js$" > /dev/null 2>&1; then
  echo "$(date -u +%FT%TZ) watchdog: bot parado, reiniciando..." >> logs/el-jefe-run.log
  setsid nohup node dist/src/index.js >> logs/el-jefe-run.log 2>&1 < /dev/null &
fi
