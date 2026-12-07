#!/bin/bash
# Gera as versões das fotos para a galeria (/fotos) a partir dos originais baixados do Drive.
#
# Uso: fotos/preparar.sh [pasta-dos-originais] [pasta-de-saida]
#   padrão: "fotos/Fotos Raw" e fotos/fotos_tratadas (as duas fora do git)
#
# Para cada JPEG em <pasta-dos-originais> (subpastas incluídas, ex.: Alan/, Ryan/) cria:
#   <saida>/thumb/<subpasta>/<nome>.jpg  miniatura de 480 px  (grade da galeria)
#   <saida>/web/<subpasta>/<nome>.jpg    versão de 2048 px    (foto ampliada)
# e escreve fotos/fotos.json com a lista, que a galeria lê.
# Usa só o sips do macOS. Pode rodar de novo: pula as fotos já geradas.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
ORIG="${1:-$DIR/Fotos Raw}"
SAIDA="${2:-$DIR/fotos_tratadas}"
ORIG="${ORIG%/}"
JSON="$DIR/fotos.json"

redimensiona() { # $1 = caminho relativo da foto
  local rel="$1"
  for spec in "thumb 480 70" "web 2048 82"; do
    set -- $spec
    local dest="$SAIDA/$1/${rel%.*}.jpg"
    [ -f "$dest" ] && continue
    mkdir -p "$(dirname "$dest")"
    sips -s format jpeg -s formatOptions "$3" -Z "$2" "$ORIG/$rel" --out "$dest" >/dev/null
  done
  echo "$rel"
}
export -f redimensiona
export ORIG SAIDA

LISTA="$(cd "$ORIG" && find . -type f \( -iname '*.jpg' -o -iname '*.jpeg' \) ! -name '._*' | sed 's|^\./||' | sort -V)"
TOTAL="$(printf '%s\n' "$LISTA" | grep -c .)"
echo "$TOTAL fotos encontradas. Gerando versões..."

printf '%s\n' "$LISTA" | tr '\n' '\0' | xargs -0 -P 8 -I{} bash -c 'redimensiona "$1"' _ {} \
  | awk -v t="$TOTAL" '{ printf "\r%d/%d", NR, t } END { print "" }'

# fotos.json: [caminho .jpg de saída, categoria] em ordem de captura (EXIF, lido pelo Spotlight/mdls).
# Categoria pelo horário do relógio das câmeras (fuso -03:00), conferido olhando as fotos:
#   p = Preparação (antes de 18:00), c = Cerimônia + fotos de família (18:00-19:45), f = Festa (19:45-00:00), a = After party (depois)
# shortcut: cortes fixos para este casamento; fotos sem data vão para o fim, sem categoria.
echo "Lendo horários das fotos..."
printf '%s\n' "$LISTA" | while IFS= read -r rel; do
  printf '%s\t%s\n' "$rel" "$(mdls -raw -name kMDItemContentCreationDate "$ORIG/$rel")"
done | awk -F'\t' '{
    m = 99999; seg = 0; cat = ""
    if (match($2, /[0-9][0-9]:[0-9][0-9]:/)) {
      hr = (substr($2, RSTART, 2) + 21) % 24; m = hr * 60 + substr($2, RSTART + 3, 2)
      if (hr < 6) m += 1440 # madrugada: depois da meia-noite
      seg = substr($2, RSTART + 6, 2)
      cat = m < 1080 ? "p" : m < 1185 ? "c" : m < 1440 ? "f" : "a"
    }
    rel = $1; sub(/\.[^.]+$/, ".jpg", rel); gsub(/\\/, "\\\\", rel); gsub(/"/, "\\\"", rel)
    printf "%07d\t  [\"%s\", \"%s\"]\n", m * 60 + seg, rel, cat
  }' | sort -s -n -k1,1 | cut -f2- \
  | awk 'BEGIN { print "[" } NR > 1 { print prev "," } { prev = $0 } END { print prev; print "]" }' > "$JSON"
echo "Pronto: $SAIDA/thumb, $SAIDA/web e $JSON"
