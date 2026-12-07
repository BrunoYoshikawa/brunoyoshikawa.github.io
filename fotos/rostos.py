"""Encontra os rostos das fotos e agrupa os da mesma pessoa, para a busca "fotos com esta pessoa" da galeria.

Uso (num venv com: insightface onnxruntime opencv-python-headless scikit-learn numpy):
  python fotos/rostos.py extrair    # lê fotos/fotos_tratadas/web, guarda rostos em fotos/rostos_dados/ (fora do git)
  python fotos/rostos.py agrupar    # agrupa e escreve fotos/rostos.json (vai para o site)

O site recebe só a caixa de cada rosto e o número do grupo. Os vetores de rosto (dado biométrico)
ficam só em fotos/rostos_dados/, que não é publicado.
"""
import json
import sys
from pathlib import Path

import numpy as np

PASTA = Path(__file__).resolve().parent
WEB = PASTA / "fotos_tratadas" / "web"
DADOS = PASTA / "rostos_dados"
CACHE = DADOS / "rostos.npz"
SAIDA = PASTA / "rostos.json"

SCORE_MIN = 0.6      # confiança mínima do detector
LADO_MIN = 48        # rosto com menos de 48 px (na versão de 2048 px) é pequeno demais para reconhecer bem
DIST_MAX = 0.6       # distância de cosseno máxima para dois rostos serem da mesma pessoa
DIST_JUNTAR = 0.45   # distância máxima entre rostos médios de dois grupos para juntar (similaridade 0.55)


def extrair():
    import cv2
    from insightface.app import FaceAnalysis

    fotos = [f for f, _ in json.loads((PASTA / "fotos.json").read_text())]
    DADOS.mkdir(exist_ok=True)
    app = FaceAnalysis(name="buffalo_l", root=str(DADOS / "modelos"), allowed_modules=["detection", "recognition"],
                       providers=["CoreMLExecutionProvider", "CPUExecutionProvider"])
    app.prepare(ctx_id=0, det_size=(1024, 1024))

    feitas, linhas = set(), []
    if CACHE.exists():  # continua de onde parou
        c = np.load(CACHE, allow_pickle=True)
        linhas = list(zip(c["foto"], c["caixa"], c["vetor"]))
        feitas = set(c["feitas"])
    for i, foto in enumerate(fotos):
        if foto in feitas:
            continue
        img = cv2.imread(str(WEB / foto))
        if img is None:
            print("não abriu:", foto)
        else:
            h, w = img.shape[:2]
            for r in app.get(img):
                x1, y1, x2, y2 = r.bbox
                if r.det_score >= SCORE_MIN and min(x2 - x1, y2 - y1) >= LADO_MIN:
                    caixa = np.array([x1 / w, y1 / h, (x2 - x1) / w, (y2 - y1) / h]).clip(0, 1)
                    linhas.append((foto, caixa, r.normed_embedding))
        feitas.add(foto)
        if i % 50 == 0 or i == len(fotos) - 1:
            salvar(linhas, feitas)
            print(f"{len(feitas)}/{len(fotos)} fotos, {len(linhas)} rostos", flush=True)


def salvar(linhas, feitas):
    np.savez(CACHE, foto=np.array([l[0] for l in linhas], dtype=object),
             caixa=np.array([l[1] for l in linhas]).reshape(-1, 4),
             vetor=np.array([l[2] for l in linhas]).reshape(-1, 512),
             feitas=np.array(sorted(feitas), dtype=object))


def agrupar():
    from sklearn.cluster import AgglomerativeClustering

    c = np.load(CACHE, allow_pickle=True)
    fotos, caixas, vetores = c["foto"], c["caixa"], c["vetor"]
    rotulos = AgglomerativeClustering(n_clusters=None, metric="cosine", linkage="average",
                                      distance_threshold=DIST_MAX).fit_predict(vetores)
    # 2a etapa: junta grupos cujo rosto médio é muito parecido (perfil, beijo e luz da pista
    # costumam virar um grupo à parte da mesma pessoa). Conferido por amostras de mosaicos.
    centros = np.array([vetores[rotulos == g].mean(0) for g in range(rotulos.max() + 1)])
    centros /= np.linalg.norm(centros, axis=1, keepdims=True)
    juncao = AgglomerativeClustering(n_clusters=None, metric="cosine", linkage="average",
                                     distance_threshold=DIST_JUNTAR).fit_predict(centros)
    rotulos = juncao[rotulos]
    # Grupo só vale se a pessoa aparece em 2+ fotos; numera do maior para o menor (0 = quem mais aparece)
    fotos_por_grupo = {}
    for f, g in zip(fotos, rotulos):
        fotos_por_grupo.setdefault(g, set()).add(f)
    validos = sorted((g for g, fs in fotos_por_grupo.items() if len(fs) >= 2), key=lambda g: -len(fotos_por_grupo[g]))
    novo = {g: i for i, g in enumerate(validos)}

    saida = {}
    for f, cx, g in zip(fotos, caixas, rotulos):
        if g in novo:
            saida.setdefault(str(f), []).append([round(float(v), 4) for v in cx] + [novo[g]])
    SAIDA.write_text(json.dumps(saida, separators=(",", ":")))
    tamanhos = [len(fotos_por_grupo[g]) for g in validos]
    print(f"{len(vetores)} rostos, {len(validos)} pessoas em 2+ fotos, {len(saida)} fotos com rosto marcado")
    print("fotos por pessoa (10 maiores):", tamanhos[:10])
    # Para conferência: rótulo de cada rosto, na ordem do cache
    np.save(DADOS / "rotulos.npy", np.array([novo.get(g, -1) for g in rotulos]))


if __name__ == "__main__":
    {"extrair": extrair, "agrupar": agrupar}[sys.argv[1] if len(sys.argv) > 1 else ""]()
