"""Lisibilité des schémas sur téléphone : taille réelle du plus petit texte quand le schéma
occupe toute la largeur d'un écran de 360 px (cas le plus défavorable courant).

Usage : python tools/lisibilite_schemas.py source/schemas [seuil_px]
Affiche chaque schéma (du pire au meilleur) ; « À REVOIR » sous le seuil (9 px par défaut).
"""
import pathlib, re, sys

src = pathlib.Path(sys.argv[1])
seuil = float(sys.argv[2]) if len(sys.argv) > 2 else 9.0
lignes = []
for f in sorted(src.glob('*/*-legendes.svg')):
    s = f.read_text(encoding='utf8')
    w = float(re.search(r'viewBox="[\d.-]+ [\d.-]+ ([\d.]+) [\d.]+"', s).group(1))
    tailles = [float(v) for v in re.findall(r'font-size="([\d.]+)"', s)]
    tailles += [float(v) for v in re.findall(r"font-size='([\d.]+)'", s)]
    tailles += [float(v) for v in re.findall(r'font-size:\s*([\d.]+)', s)]
    if not tailles:
        print(f'?         {f.parent.name} : aucune taille de police trouvée')
        continue
    # on ignore les indices (tspan) et repères de moins de 24 unités s'ils sont rares
    k = 360 / w
    tri = sorted(tailles)
    mini = tri[len(tri) // 20] if len(tri) >= 20 else tri[0]   # 5e centile : écarte un indice isolé
    med = tri[len(tri) // 2]
    lignes.append((mini * k, med * k, f.parent.name, int(w)))
for mini, med, nom, w in sorted(lignes):
    etat = 'À REVOIR' if mini < seuil else 'ok'
    print(f'{etat:9s} {nom:40s} largeur {w:5d}  petit texte {mini:4.1f} px  texte médian {med:4.1f} px')
