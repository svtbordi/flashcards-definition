"""Schémas à légender : assemble www/data/schemas.json à partir de source/schemas/.

Usage : python tools/build_schemas.py source/schemas www/data/schemas.json

source/schemas/catalogue.xlsx, onglet « catalogue » :
  chapitre ; schema ; type (titre à dessiner / légende / leurre) ; numero ; terme ; a garder (oui/non) ; source ; groupe
  une ligne « titre à dessiner » par schéma : le titre montré en mode « Dessiner » (sinon, la balise <title> du SVG).
  une ligne « légende » par numéro du schéma ; une ligne « leurre » par étiquette erronée (sans numéro).
  un leurre marqué « non » n'est pas proposé ; vide ou « oui » : proposé.
  groupe (facultatif) : une légende d'un groupe ne propose que les légendes et leurres de ce groupe (vaisseaux entre eux…).
  réponses acceptées (facultatif, lignes « légende ») : autres réponses tapées comptées justes, séparées par « ; »
    (synonymes, sigles : « REG » pour « Réticulum endoplasmique granuleux »).
  saisie (facultatif, lignes « légende ») : « non » = toujours en propositions, jamais tapée ; « oui » = tapée même si
    l'appli la garderait en propositions (phrase, formule, valeur chiffrée) ; vide = choix de l'appli.
source/schemas/<chapitre>_<schema>/<…>-numeros.svg
  version numérotée du schéma : chaque numéro est un <g class="legende" data-n="…">.
source/schemas/<chapitre>_<schema>/<…>-legendes.svg
  version légendée, montrée pour la correction du mode « Dessiner ».

source/schemas/<chapitre>_<schema>/propositions/propositions.json (facultatif)
  { terme: fichier.svg } : ces termes (légendes ou leurres) sont proposés en image (petit schéma) au lieu d'un texte.

Le titre affiché vient de la balise <title> du SVG, sauf s'il contient une légende à trouver (« Artère musculaire »,
« Double circulation »…) : on prend alors le titre neutre de TITRES, pour ne pas donner la réponse.
Les attributs data-terme et la balise <title> sont retirés du SVG publié (sinon la réponse apparaîtrait au survol).
"""
import json, pathlib, re, sys, unicodedata

from openpyxl import load_workbook

TITRES = {
    'potentiel-action': 'Variation du potentiel de membrane d’un neurone',
    'double-circulation': 'Organisation de l’appareil circulatoire',
    'artere-musculaire': 'Paroi d’un vaisseau : coupe 1 (microscopie optique)',
    'arteriole-musculaire': 'Paroi d’un vaisseau : coupe 2 (microscopie électronique)',
    'capillaire': 'Paroi d’un vaisseau : coupe 3 (microscopie électronique)',
    'controle-sympathique': 'Contrôle nerveux de la fréquence cardiaque (1)',
    'controle-parasympathique': 'Contrôle nerveux de la fréquence cardiaque (2)',
    'jonction-serree': 'Jonction entre deux cellules épithéliales (1)',
    'jonction-adherente': 'Jonction entre deux cellules épithéliales (2)',
    'desmosome': 'Jonction entre deux cellules épithéliales (3)',
    'hemidesmosome': 'Pôle basal d’une cellule épithéliale (1)',
    'point-focal': 'Pôle basal d’une cellule épithéliale (2)',
    'jonction-communicante': 'Jonction entre deux cellules épithéliales (4)',
    # « pulmonaire » contient « air » (légende) : titre neutre
    'surface-pulmonaire': 'Surface d’échange respiratoire chez un Mammifère',
    # « Géotherme terrestre » contient la légende « Géotherme » : titre neutre
    'geotherme': 'Température en fonction de la profondeur dans la Terre',
}


def norm(s):
    s = unicodedata.normalize('NFD', str(s).strip().lower().replace('œ', 'oe').replace('’', "'"))
    return re.sub(r'\s+', ' ', ''.join(ch for ch in s if unicodedata.category(ch) != 'Mn'))


src, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
wb = load_workbook(src / 'catalogue.xlsx', read_only=True, data_only=True)
schemas, leurres, a_dessiner = {}, [], {}
for row in list(wb['catalogue'].iter_rows(values_only=True))[1:]:
    row = (tuple(row) + (None,) * 10)[:10]
    groupe = str(row[7]).strip() if row[7] is not None and str(row[7]).strip() else None
    accepte = [x.strip() for x in str(row[8] or '').split(';') if x.strip()]
    saisie = norm(row[9] or '')
    assert saisie in ('', 'oui', 'non'), f'{row[1]} « {row[4]} » : saisie « {row[9]} » (attendu : oui, non ou vide)'
    if not row[1] or row[4] is None or not str(row[4]).strip():
        continue
    chap, slug, kind, terme = str(row[0]).strip(), str(row[1]).strip(), norm(row[2] or ''), str(row[4]).strip()
    if kind.startswith('titre'):
        a_dessiner[slug] = terme
        continue
    if kind.startswith('leurre'):
        if norm(row[5] or '') != 'non':
            leurres.append((slug, terme, groupe))
        continue
    assert kind.startswith('legende'), f'{slug} « {terme} » : type « {row[2]} » (attendu : légende ou leurre)'
    s = schemas.setdefault(slug, {'id': slug, 'chapitre': chap, 'legendes': [], 'leurres': []})
    s['legendes'].append({'n': int(row[3]), 'terme': terme, **({'groupe': groupe} if groupe else {}),
                          **({'accepte': accepte} if accepte else {}), **({'saisie': saisie == 'oui'} if saisie else {})})
for slug, terme, groupe in leurres:
    assert slug in schemas, f'leurre « {terme} » : schéma « {slug} » sans légende'
    if groupe:
        groupes = {l.get('groupe') for l in schemas[slug]['legendes']}
        assert groupe in groupes, f'leurre « {terme} » : groupe « {groupe} » sans légende dans « {slug} »'
        schemas[slug].setdefault('leurresGroupes', {}).setdefault(groupe, []).append(terme)
    else:
        schemas[slug]['leurres'].append(terme)

result = []
for slug, s in schemas.items():
    files = list(src.glob(f'*_{slug}/*-numeros.svg'))
    assert len(files) == 1, f'{slug} : {len(files)} fichier(s) SVG numéroté(s)'
    svg = files[0].read_text(encoding='utf8')
    titre = re.search(r'<title>(.*?)</title>', svg, re.S)
    titre = titre.group(1).strip().replace("'", '’') if titre else slug
    dessin = a_dessiner.get(slug, titre)  # les légendes contenues dans ce titre ne sont pas à cocher
    corr = list(src.glob(f'*_{slug}/*-legendes.svg'))
    assert len(corr) == 1, f'{slug} : {len(corr)} fichier(s) SVG légendé(s)'
    corrige = re.sub(r'<title>.*?</title>', '', corr[0].read_text(encoding='utf8'), flags=re.S)
    corrige = re.sub(r'\sdata-terme="[^"]*"', '', corrige)
    corrige = re.sub(r'>\s+<', '><', corrige).strip()
    termes = {norm(l['terme']) for l in s['legendes']}
    if any(t in norm(titre) for t in termes):
        assert slug in TITRES, f'{slug} : le titre « {titre} » donne une réponse ; ajouter un titre neutre dans TITRES'
        titre = TITRES[slug]
    svg = re.sub(r'<title>.*?</title>', '', svg, flags=re.S)
    svg = re.sub(r'\sdata-terme="[^"]*"', '', svg)
    svg = re.sub(r'>\s+<', '><', svg)
    nums = sorted(int(x) for x in re.findall(r'class="legende" data-n="(\d+)"', svg))
    attendus = sorted(l['n'] for l in s['legendes'])
    assert nums == attendus, f'{slug} : numéros du SVG {nums} ≠ catalogue {attendus}'
    # un leurre ne doit jamais être la bonne réponse d'un autre numéro du même schéma
    s['leurres'] = [x for x in dict.fromkeys(s['leurres']) if norm(x) not in termes]
    for g, xs in s.get('leurresGroupes', {}).items():
        s['leurresGroupes'][g] = [x for x in dict.fromkeys(xs) if norm(x) not in termes]
    s['legendes'].sort(key=lambda l: l['n'])
    props = files[0].parent / 'propositions' / 'propositions.json'
    if props.exists():
        connus = termes | {norm(x) for x in s['leurres']} | {norm(x) for xs in s.get('leurresGroupes', {}).values() for x in xs}
        images = {}
        for terme, fichier in json.loads(props.read_text(encoding='utf8')).items():
            assert norm(terme) in connus, f'{slug} : image « {terme} » sans légende ni leurre de ce nom'
            img = (props.parent / fichier).read_text(encoding='utf8')
            img = re.sub(r'<title>.*?</title>', '', img, flags=re.S)
            images[terme] = re.sub(r'>\s+<', '><', img).strip()
        s['images'] = images
    result.append(dict(s, titre=titre, svg=svg.strip(), dessin=dessin, corrige=corrige))

result.sort(key=lambda s: (s['chapitre'], s['titre']))
out.write_text(json.dumps({'schemas': result}, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
print('ok', out, len(result), 'schémas,', sum(len(s['legendes']) for s in result), 'légendes,',
      round(out.stat().st_size / 1e3), 'ko')
