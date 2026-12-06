# Findings

Checked by decoding with libjpeg-turbo (through Pillow) on 2026-12-05. Chrome and Firefox use libjpeg-turbo, so their results should match. Safari uses Apple's decoder and may differ.

- **Strict component order.** libjpeg-turbo rejects any reordering or relabelling of components in an interleaved baseline scan: swapped SOF entries, swapped SOF IDs and swapped SOS IDs all fail with "broken data stream". A Cb/Cr swap is only possible in progressive files, by swapping the component ID in the single-component AC scans. The result is subtle (mean change about 3.8/255), because DC carries most of the colour.
- **"Safe" Huffman symbol swaps still desync.** Swapping AC symbols of equal size (0x01 ↔ 0x11) keeps each individual read in sync, but the changed zero-runs push the coefficient index past 63. The block then ends early and the leftover bits are read as the next block's DC. How much damage you get depends on how common the symbol is: 0x01↔0x11 gives a mean change of 115/255, 0x41↔0x51 only 0.7.
- **Adobe transform=0 only works without JFIF.** The JFIF APP0 marker takes priority, so it has to be removed for libjpeg to treat the data as RGB. Then black turns teal (0,128,128) and white turns salmon (255,128,128).
- **Quantization-table swaps depend on quality.** At quality 90, pointing Y at the chroma table is barely visible, because the two tables are close.
- **Restart markers contain the damage.** The same 12-byte sprinkle that wipes out a plain baseline file leaves only thin 16-px streaks when there's an RST after every MCU row.
