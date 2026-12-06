# Prepara le foto del quaderno prima di mandarle a Claude. Gli originali non si toccano.
#  1) rotazione EXIF (il telefono salva le foto "di traverso" con un'etichetta che l'API ignora)
#  2) RADDRIZZAMENTO DELL'INCLINAZIONE del foglio: misura l'angolo dalle righe del foglio
#     a quadretti e ruota di conseguenza (aggiunto 6/12/2026)
#  3) le foto molto alte e strette (tipico di WhatsApp: 942x2040): oltre alla pagina intera
#     (__0intera) scrivo due metà che si sovrappongono (__1di2, __2di2), usate come
#     ingrandimento: l'API non le rimpicciolisce e la scrittura resta leggibile
# Uso: python raddrizza-foto.py <cartella_foto> <cartella_uscita>
# Per ogni foto scrive "nome.ext" (intera, raddrizzata) oppure "nome__1di2.ext" e "nome__2di2.ext".
import sys, os
import numpy as np
from PIL import Image, ImageOps, ImageFilter

MAX_ANGOLO = 20.0       # gradi: oltre non ci fidiamo della misura
SOGLIA_ALTA = 1.6       # altezza/larghezza oltre la quale spezzo in due
SOVRAPPOSIZIONE = 0.14  # quota di altezza condivisa tra le due metà


def punteggio(piccola, ang):
    r = piccola.rotate(ang, resample=Image.BILINEAR, fillcolor=128)
    a = np.asarray(r, dtype=np.float32)
    h, w = a.shape
    a = a[int(h * 0.1):int(h * 0.9), int(w * 0.1):int(w * 0.9)]
    prof = a.mean(axis=1)
    d = np.diff(prof)
    return float((d * d).sum())  # righe orizzontali nitide => differenze tra righe alte


def misura_angolo(im):
    g = ImageOps.grayscale(im)
    s = 700.0 / max(g.size)
    if s < 1:
        g = g.resize((int(g.size[0] * s), int(g.size[1] * s)), Image.LANCZOS)
    # togli l'illuminazione (passa-alto) per far risaltare righe e scrittura
    blur = g.filter(ImageFilter.GaussianBlur(12))
    hp = Image.fromarray(np.clip(128 + (np.asarray(g, np.float32) - np.asarray(blur, np.float32)) * 3, 0, 255).astype(np.uint8))
    best, bs = 0.0, -1
    for a in np.arange(-MAX_ANGOLO, MAX_ANGOLO + 0.01, 1.0):
        sc = punteggio(hp, a)
        if sc > bs:
            best, bs = a, sc
    for a in np.arange(best - 1.0, best + 1.01, 0.1):
        sc = punteggio(hp, a)
        if sc > bs:
            best, bs = a, sc
    return round(float(best), 1)


def salva(im, path, ext):
    if ext in ('.jpg', '.jpeg'):
        im.convert('RGB').save(path, quality=93)
    else:
        im.save(path)


def main():
    src, dst = sys.argv[1], sys.argv[2]
    os.makedirs(dst, exist_ok=True)
    for name in sorted(os.listdir(src)):
        p = os.path.join(src, name)
        ext = os.path.splitext(name)[1].lower()
        if not os.path.isfile(p) or ext not in ('.jpg', '.jpeg', '.png', '.webp'):
            continue
        im = ImageOps.exif_transpose(Image.open(p)).convert('RGB')
        ang = misura_angolo(im)
        note = []
        if abs(ang) >= 0.5:
            # PIL ruota in senso antiorario con angolo positivo: stesso segno usato nella misura
            im = im.rotate(ang, resample=Image.BICUBIC, expand=True, fillcolor=(235, 235, 235))
            note.append('inclinazione corretta di %+.1f°' % ang)
        else:
            note.append('già dritta')
        w, h = im.size
        base = os.path.splitext(name)[0]
        if h > w * SOGLIA_ALTA:
            salva(im, os.path.join(dst, base + '__0intera' + ext), ext)
            half = h * (0.5 + SOVRAPPOSIZIONE / 2)
            salva(im.crop((0, 0, w, int(half))), os.path.join(dst, base + '__1di2' + ext), ext)
            salva(im.crop((0, int(h - half), w, h)), os.path.join(dst, base + '__2di2' + ext), ext)
            note.append('intera + 2 ingrandimenti')
        else:
            salva(im, os.path.join(dst, name), ext)
        print(f"{name}: " + ', '.join(note))


main()
