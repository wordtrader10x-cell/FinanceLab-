#!/usr/bin/env python3
"""Refaz a saudação pré-gravada do MAGNATA (public/voz/*.mp3).

Voz padrão: pt-BR-AntonioNeural, pitch -6Hz, rate +18% — masculina
grave e CLARA falando português (a anterior, en-GB-RyanNeural,
embolava o português no A06; Paulo, 28/12/2026 15:14). Paulo
aprovou essa voz ("ficou perfeito", 15:23) e mandou acelerar só
para 1,2x: a aprovada era rate -2%, e -2% × 1,2 ≈ +18%.
Os arquivos atuais foram acelerados dos aprovados com atempo=1.2
(timbre preservado); este script reproduz o equivalente.
Trocar a voz: MAGNATA_GREETING_VOICE / _PITCH / _RATE no ambiente.
Amostras para Paulo escolher: workspace/financelab/amostras-voz/.
Requer: pip install edge-tts
"""
import asyncio
import os

import edge_tts

VOICE = os.environ.get("MAGNATA_GREETING_VOICE", "pt-BR-AntonioNeural")
PITCH = os.environ.get("MAGNATA_GREETING_PITCH", "-6Hz")
RATE = os.environ.get("MAGNATA_GREETING_RATE", "+18%")


async def main() -> None:
    base = os.path.join(os.path.dirname(__file__), "..", "public", "voz")
    os.makedirs(base, exist_ok=True)
    for part, saud in [("dia", "Bom dia"), ("tarde", "Boa tarde"), ("noite", "Boa noite")]:
        for trat in ["senhor", "madame"]:
            path = os.path.join(base, f"saudacao-{part}-{trat}.mp3")
            com = edge_tts.Communicate(
                f"{saud}, {trat}. Em que posso te ajudar?",
                VOICE, pitch=PITCH, rate=RATE,
            )
            await com.save(path)
            print(path, os.path.getsize(path))


if __name__ == "__main__":
    asyncio.run(main())
