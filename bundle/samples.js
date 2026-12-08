// Real entries, chosen so a first-time user sees each verdict without hunting for examples.
export const REFERENCE_SAMPLES = [
  {
    id: "seminal",
    label: "Seminal paper",
    hint: "LeCun, Bengio & Hinton, Nature 2015. Should verify.",
    text: "LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature, 521(7553), 436–444. https://doi.org/10.1038/nature14539",
  },
  {
    id: "retracted",
    label: "Retracted paper",
    hint: "Wakefield et al., The Lancet 1998. Retracted in 2010.",
    text: "Wakefield, A. J., Murch, S. H., Anthony, A., et al. (1998). Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children. The Lancet, 351(9103), 637–641. https://doi.org/10.1016/S0140-6736(97)11096-0",
  },
  {
    id: "fabricated",
    label: "Fabricated DOI",
    hint: "A plausible citation that no registry has ever recorded.",
    text: "Okafor, L. M., & Reinholt, J. (2023). Quantum-entangled transformers for zero-shot protein folding. Nature, 618(7964), 211–219. https://doi.org/10.1038/s41586-023-99999-9",
  },
  {
    id: "mismatch",
    label: "Wrong year and author",
    hint: "A real arXiv paper cited with the wrong year and an author who did not write it.",
    text: "Vaswani, A., Shardlow, M., & Polosukhin, I. (2019). Attention is all you need. arXiv:1706.03762",
  },
  {
    id: "title-only",
    label: "No DOI",
    hint: "Watson & Crick 1953, matched by title alone.",
    text: "Watson, J. D., & Crick, F. H. C. (1953). Molecular structure of nucleic acids: A structure for deoxyribose nucleic acid. Nature, 171(4356), 737–738.",
  },
];

export const CLAIM_SAMPLES = [
  { id: "seminal", label: "Seminal paper", claim: { doi: "10.1038/nature14539", title: "Deep learning", authors: "Yann LeCun; Yoshua Bengio; Geoffrey Hinton", year: "2015", venue: "Nature" } },
  { id: "retracted", label: "Retracted paper", claim: { doi: "10.1016/S0140-6736(97)11096-0", title: "", authors: "", year: "", venue: "" } },
  { id: "fabricated", label: "Fabricated DOI", claim: { doi: "10.1038/s41586-023-99999-9", title: "Quantum-entangled transformers for zero-shot protein folding", authors: "L. M. Okafor; J. Reinholt", year: "2023", venue: "Nature" } },
  { id: "mismatch", label: "Wrong year", claim: { doi: "10.48550/arXiv.1706.03762", title: "Attention is all you need", authors: "Ashish Vaswani", year: "2019", venue: "" } },
];

export const SEARCH_SAMPLES = ["attention is all you need", "CRISPR-Cas9 genome editing", "retraction of scientific articles"];
