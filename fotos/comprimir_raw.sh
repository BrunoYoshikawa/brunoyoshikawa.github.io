#!/bin/bash
# Comprime os originais em JPEG XL sem perda, para guardar no R2 ocupando ~20% menos.
#
# Uso: fotos/comprimir_raw.sh [pasta-dos-originais] [pasta-de-saida]
#   padrão: "fotos/Fotos Raw" e fotos/originais_jxl (as duas fora do git)
#
# Para cada JPEG cria <saida>/<subpasta>/<nome>.jxl (recompressão sem perda: guarda o JPEG
# inteiro) e confere na hora que o djxl devolve o arquivo byte a byte igual; se não devolver,
# apaga o .jxl e o script termina com erro. Também grava <saida>/SHA256SUMS dos originais.
# Os originais não são alterados. Pode rodar de novo: pula as fotos já comprimidas.
#
# Voltar ao JPEG original:   djxl foto.jxl foto.jpg
# Conferir tudo depois:      (restaure os .jpg numa pasta) && cd pasta && shasum -a 256 -c SHA256SUMS
# Precisa de: brew install jpeg-xl
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
ORIG="${1:-$DIR/Fotos Raw}"
SAIDA="${2:-$DIR/originais_jxl}"
ORIG="${ORIG%/}"
mkdir -p "$SAIDA"

comprime() { # $1 = caminho relativo da foto
  local rel="$1" dest="$SAIDA/${1%.*}.jxl"
  [ -f "$dest" ] && { echo "ok $rel"; return; }
  mkdir -p "$(dirname "$dest")"
  local tmp; tmp="$(mktemp -d)"
  cjxl --lossless_jpeg=1 -e 7 --quiet "$ORIG/$rel" "$tmp/f.jxl"
  djxl --quiet "$tmp/f.jxl" "$tmp/f.jpg"
  if cmp -s "$ORIG/$rel" "$tmp/f.jpg"; then
    mv "$tmp/f.jxl" "$dest"; echo "ok $rel"
  else
    echo "FALHOU $rel"
  fi
  rm -rf "$tmp"
}
export -f comprime
export ORIG SAIDA

LISTA="$(cd "$ORIG" && find . -type f \( -iname '*.jpg' -o -iname '*.jpeg' \) ! -name '._*' | sed 's|^\./||' | sort -V)"
TOTAL="$(printf '%s\n' "$LISTA" | grep -c .)"
echo "$TOTAL fotos encontradas. Comprimindo e conferindo..."

RESULT="$(printf '%s\n' "$LISTA" | tr '\n' '\0' | xargs -0 -P 8 -I{} bash -c 'comprime "$1"' _ {} \
  | awk -v t="$TOTAL" '{ printf "\r%d/%d", NR, t > "/dev/stderr" } /^FALHOU/')"
echo >&2

echo "Gravando SHA256SUMS dos originais..."
(cd "$ORIG" && printf '%s\n' "$LISTA" | tr '\n' '\0' | xargs -0 shasum -a 256) > "$SAIDA/SHA256SUMS"

if [ -n "$RESULT" ]; then
  echo "Estas fotos não voltaram idênticas (sem .jxl, guarde o JPEG original delas):"
  echo "$RESULT"
  exit 1
fi
echo "Pronto: $TOTAL fotos em $SAIDA ($(du -sh "$SAIDA" | cut -f1)), todas conferidas."
