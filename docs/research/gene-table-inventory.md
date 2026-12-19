# Gene annotation table inventory (research, 2026-12-19)

Goal: host minimal per-assembly gene tables (gene ID, symbol, description, biotype, maybe chromosome) for single-cell apps. Public web sources only. "(est.)" marks estimates; "(unverified)" marks things I could not fetch or confirm.

## 0. Findings that change the plan

- **Ensembl 116 / Ensembl Genomes 63 (released 11 June 2026) is "the final release on the current Ensembl platforms"; "from summer 2026, all new data will be accessible from the new site at beta.ensembl.org"** (https://www.ebi.ac.uk/about/news/updates-from-data-resources/ensembl-116-release/). The page says nothing about FTP/REST continuity. The Ensembl 2026 paper reportedly says Beta updates about every 2 weeks (search snippet only, unverified). The FTP/REST release checks in section 1 may stop moving. Re-check before building the automation.
- Ensembl and GENCODE **GTF files have no gene description**. Descriptions come from Ensembl GFF3 (`description=` on gene lines; known format, not re-verified here), BioMart/REST, NCBI `gene_info`, or VEuPathDB GFF.
- VEuPathDB directory listings returned 404 or "Loading..." (JS app) to my fetcher. The ToxoDB file layout below comes from a third-party post, not a listing.

## 1. Sources

### 1.1 Overview

| Source | Genomes | Cadence | Direct gene table? | Symbol | Description | Biotype | Chr |
|---|---|---|---|---|---|---|---|
| GENCODE | 2 (human GRCh38, mouse GRCm39) | 2-3/yr; human 50 = 06.2026, mouse M39 = 06.2026 | No; GTF/GFF3 | `gene_name` | No | `gene_type` | Yes |
| Ensembl (vertebrates + model organisms) | ~356 species entries in REST `info/species` (est., counted from the JSON) | 116 = 11 Jun 2026; last on current platform | GFF3 (gene lines), BioMart, REST | `Name` | `description` (with `[Source:...]` tag) | `biotype` | Yes |
| Ensembl Genomes (63) | Plants 267 genomes / 130 species; Fungi 1,499 / 860; Protists 236 / 139; Metazoa 386 / 354; Bacteria 31,332 (out of scope) | Tied to Ensembl (EG 63 = Ensembl 116 databases) | GFF3 | partial | `description` | `biotype` | Yes |
| VEuPathDB | >800 organisms, 857 genomes (Release 71, Aug 2026) | Bimonthly; paused after 68 (Sep 2024), resumed with 69 (Mar 2026) | GFF per organism; curated product descriptions | sparse | yes (curated "gene product") | gene type in GFF | Yes |
| NCBI Gene / RefSeq | 2,478 RefSeq-annotated eukaryote assemblies; 917 vertebrate (NCBI Datasets API, 2026-12) | `gene_info` recalculated daily; RefSeq release 238; per-assembly annotation releases | Yes: `gene_info.gz` per taxon | Symbol | description | type_of_gene | chromosome |
| MyGene.info | 54,133 species; 96,725,694 genes (build 20261213) | Rolling builds | REST/batch only | yes | `name` | `type_of_gene` | `genomic_pos` |

Sources: GENCODE releases https://www.gencodegenes.org/human/releases.html and https://www.gencodegenes.org/mouse/releases.html; EG counts from `https://ftp.ebi.ac.uk/ensemblgenomes/pub/current/<division>/summary.txt`; Ensembl species https://rest.ensembl.org/info/species?content-type=application/json; VEuPathDB NAR 2026 https://academic.oup.com/nar/advance-article/doi/10.1093/nar/gkag1245/9111118; NCBI counts https://api.ncbi.nlm.nih.gov/datasets/v2/genome/taxon/2759/dataset_report?filters.assembly_source=refseq&filters.has_annotation=true&filters.assembly_version=current&page_size=1 (taxon 7742 for vertebrates); MyGene https://mygene.info/v3/metadata.

### 1.2 Release cadence and detection

| Source | New-release signal (programmatic) | Notes |
|---|---|---|
| GENCODE | List `https://ftp.ebi.ac.uk/pub/databases/gencode/Gencode_human/` for `release_NN`; `latest_release/` is a directory (mtime 2026-06-09). Mouse: `.../Gencode_mouse/`. | Human history (release, date, Ensembl): 43 02.2023 (109), 44 07.2023 (110), 45 01.2024 (111), 46 05.2024 (112), 47 10.2024 (113), 48 05.2025 (114), 49 09.2025 (115), 50 06.2026 (116). Mouse: M34 01.2024 ... M39 06.2026, same Ensembl numbers. |
| Ensembl | `GET https://rest.ensembl.org/info/data/?content-type=application/json` returns `{"releases":[116]}`; `https://ftp.ensembl.org/pub/` has `release-NNN/` and `current_*`. | FTP mtimes are unreliable (release-115 shows 2026-10-19). Use the release number, not dates. Post-116 behaviour on beta.ensembl.org unverified. |
| Ensembl Genomes | `GET https://rest.ensembl.org/info/eg_version?content-type=application/json` returns `{"version":63}`; `https://ftp.ebi.ac.uk/ensemblgenomes/pub/VERSION` contains `63`. | Per division: `new_genomes.txt`, `removed_genomes.txt`, `updated_assemblies.txt`, `updated_annotations.txt`, `renamed_genomes.txt`, `summary.txt`, `species_Ensembl<Div>.txt`, `species_metadata_*.json` (plants: 1.0 GB, skip). Release 63 summaries: plants +35 new / 8 removed; fungi 0 new / 3 removed / 6 renamed; protists 0 new / 4 removed; metazoa +18 / 18 removed / 2 renamed. No updated annotations in any division, so most rows are unchanged between releases. |
| VEuPathDB | No version endpoint found. Probe `https://<site>.org/common/downloads/release-<N+1>/<Org>/gff/data/<Site>-<N+1>_<Org>.gff` with HEAD. Release news page lists releases (URL not found). | Pattern for release 68 from https://support.bioconductor.org/p/9160897/ : `https://toxodb.org/common/downloads/release-68/TgondiiME49/gff/data/ToxoDB-68_TgondiiME49.gff`. Release 71 = Aug 2026. Directory listing returned 404 to my fetcher (unverified from here). NAR 2026 also mentions a REST API (`/service/...` returned 401 to me). |
| NCBI | Gene: `Last-Modified`/content hash of `https://ftp.ncbi.nlm.nih.gov/gene/DATA/GENE_INFO/<Group>/<Taxon>.gene_info.gz` (README: "recalculated daily"; the date may change with no content change, so hash it). RefSeq: `https://ftp.ncbi.nlm.nih.gov/refseq/release/RELEASE_NUMBER` (238). Per assembly: Datasets API `annotation_info.release_date`. | NCBI Gene is keyed on taxon, not assembly; GeneIDs persist across assemblies. |
| MyGene.info | `GET https://mygene.info/v3/metadata` -> `build_version`, `build_date`. | v2 API annotation "won't be updated any more". |

### 1.3 Where the data lives

| Source | Location | Size seen | Notes |
|---|---|---|---|
| GENCODE | `https://ftp.ebi.ac.uk/pub/databases/gencode/Gencode_human/release_50/` (GTF/GFF3, comprehensive and basic) | not fetched | GTF has `gene_id`, `gene_name`, `gene_type`, `hgnc_id`; no description. IDs carry version suffixes. |
| Ensembl human | `https://ftp.ensembl.org/pub/current_gff3/homo_sapiens/Homo_sapiens.GRCh38.116.chr.gff3.gz` | 103 MB | Download is large for ~79k gene lines. Alternatives: BioMart, REST lookup. |
| Ensembl mouse | `https://ftp.ensembl.org/pub/current_gff3/mus_musculus/Mus_musculus.GRCm39.116.chr.gff3.gz` | 77 MB | |
| Ensembl Genomes | `https://ftp.ebi.ac.uk/ensemblgenomes/pub/current/<plants\|fungi\|protists\|metazoa>/gff3/<species>/` | | Also `gtf/`, `tsv/`, `json/` directories. |
| VEuPathDB | `https://<site>.org/common/downloads/release-<N>/<OrgCode>/gff/data/<Site>-<N>_<OrgCode>.gff` | not verified | Central page `https://veupathdb.org/veupathdb/app/downloads`. NAR 2026: "updated descriptions and previous descriptions are provided in the organism-specific download directories". |
| NCBI | `https://ftp.ncbi.nlm.nih.gov/gene/DATA/GENE_INFO/Mammalia/Homo_sapiens.gene_info.gz` (4.9 MB), `Mus_musculus.gene_info.gz` (3.8 MB), `Protozoa/Plasmodium_falciparum.gene_info.gz` (146 KB) | | 16 columns incl. tax_id, GeneID, Symbol, LocusTag, Synonyms, dbXrefs, chromosome, description, type_of_gene, nomenclature-authority symbol and name. Toxoplasma file not in the Protozoa listing I read. Datasets: `datasets download gene taxon ...` gives `data_report.jsonl` with GeneID, symbol, description, type. |
| MyGene | `https://mygene.info/v3/query` / `/gene` (POST batch) | | No bulk dump documented. API terms only. |

Field gaps to plan around: GENCODE has no description (join Ensembl, or take Ensembl GFF3 for the same release). Ensembl descriptions carry a `[Source:HGNC Symbol;Acc:HGNC:nnn]` suffix to strip or keep as provenance. VEuPathDB symbols are sparse (most genes only have IDs like `TGME49_200010`; this is general knowledge, unverified).

## 2. Licence and terms for redistributing derived tables

None of these sources publishes a CC0/CC-BY licence for gene annotations. All say "open" with attribution or caveats. Quotes are exact fragments returned by the pages.

| Source | Terms (quoted) | Reading |
|---|---|---|
| EMBL-EBI (covers Ensembl FTP, GENCODE site) https://www.ebi.ac.uk/about/terms-of-use/ | "EMBL-EBI itself places no additional restrictions on the use or redistribution of the data" other than those of the original data owners. "EMBL-EBI expects attribution (e.g. in publications, services or products) for the use of any of its Data Resources". Users must ensure their use "does not infringe any of the rights of such third parties." | Redistribution allowed; attribute; third-party content is on us. |
| Ensembl https://jun2026.archive.ensembl.org/info/about/legal/disclaimer.html | "Ensembl imposes no restrictions on access to, or use of, the data provided and the software used to analyse and present it." "Ensembl data generated by members of the project are available without restriction." Code: "provided under the Apache 2.0 licence". | Safe for derived tables. Descriptions partly come from third parties (HGNC, UniProt, ...), so keep source tags and cite. |
| GENCODE https://www.gencodegenes.org/pages/data_access.html | "All the GENCODE project data is open access." Governed by EBI terms. | Allowed with attribution; cite the GENCODE paper. |
| NCBI https://www.ncbi.nlm.nih.gov/home/about/policies/ | "NCBI itself places no restrictions on the use or distribution of the data contained therein." But submitters "may claim patent, copyright, or other intellectual property rights in all or a portion of the data", and NCBI "cannot provide comment or unrestricted permission". For services using scripted access: "NCBI's Disclaimer and Copyright notice must be evident to users of your service." | NCBI-authored Gene/RefSeq records are fine to redistribute; show the disclaimer link; some GenBank-submitted text may carry third-party claims (low risk for gene descriptions). |
| VEuPathDB NAR 2026 (see 1.1) | VEuPathDB-produced data is available "without restriction or embargo" via downloads and REST API; archive-sourced data has "full provenance, citation, and terms of reuse provided via the Datasets table". Registration is free and "does not gate access to data". No licence name stated. The 2020 sub-release policy PDF (https://static-content.veupathdb.org/documents/VEuPathDB_Data_Sub_Release_policy_rev_02April2020.pdf) was unreadable to me. | Probably OK, but there is no explicit licence text. Email VEuPathDB for a written statement before publishing, and cite per their citation guidance. Also note the NAR text says "login is required to use the resource" (web app); confirm file downloads stay anonymous for automation. |
| MyGene.info https://docs.mygene.info/en/latest/terms.html | General TSRI terms: data "AS-IS"; must "retain and display all copyright and other proprietary notices"; TSRI "may alter ... these terms at any time". No data licence; the data is an aggregate of upstream sources. | Do not mirror. Use only as a lookup fallback. |

Practical rule: ship a `NOTICE` per table with source, release, URL, retrieval date, and the upstream attribution line. This is not legal advice.

## 3. Starter set

Gene counts: GENCODE stats pages (human 50: https://www.gencodegenes.org/human/stats_50.html, mouse M39: https://www.gencodegenes.org/mouse/stats_M39.html); Toxoplasma from Ensembl Protists (ToxoDB import) https://jun2026-protists.ensembl.org/Toxoplasma_gondii/Info/Annotation .

| Genome | Genes | Source to use | Why |
|---|---|---|---|
| Human GRCh38.p14 | 78,733 (19,442 protein-coding; 35,885 lncRNA; 14,702 pseudogenes); 644,292 transcripts | Ensembl 116 GFF3 (same gene set as GENCODE 50, Ensembl 116) | Same ENSG IDs as GENCODE; GFF3 adds description and biotype. GENCODE GTF used only as cross-check of `gene_type`. |
| Mouse GRCm39 | 78,289 (21,540 protein-coding; 36,103 lncRNA; 13,818 pseudogenes) | Ensembl 116 GFF3 (= GENCODE M39) | Same reasoning. The Ensembl-side gene count was not readable; assume it matches M39 (unverified). |
| T. gondii ME49 (GCA_000006565.2) | 8,778 = 8,140 coding + 614 non-coding + 24 pseudogenes (Ensembl Protists) | ToxoDB GFF (VEuPathDB) | Requested organism; ToxoDB is the authority with community-curated descriptions, and updates faster than the Ensembl Protists copy. Fallback: Ensembl Protists GFF3 (same pipeline as human/mouse). |
| Optional 4th: P. falciparum 3D7 | ~5,400 (est.; NCBI `gene_info.gz` is 146 KB) | PlasmoDB GFF | Same VEuPathDB parser as ToxoDB; proves the second VEuPathDB organism. |

Table design assumed: columns `gene_id, symbol, description, biotype, chromosome` (TSV, plus Parquet). Raw ~70-100 bytes per gene (est.: ID 15, symbol 7, description 40-55 with many lncRNAs empty, biotype 15, chr 3, separators 5).

Calibration: NCBI `Plasmodium_falciparum.gene_info.gz` is 146 KB for roughly 5-6k genes, about 26 bytes/gene gzipped with 16 columns; `Homo_sapiens.gene_info.gz` 4.9 MB for all NCBI human genes. A 5-column table should land at about 18-28 bytes/gene gzipped. Parquet (zstd, dictionary-encoded biotype/chromosome) is expected to be about the same, +/-25%; footer overhead is a few KB.

| Genome | Raw TSV (est.) | TSV.gz (est.) | Parquet (est.) |
|---|---|---|---|
| Human GRCh38 | 5.5-7.9 MB | 1.5-2.2 MB | 1.2-2.0 MB |
| Mouse GRCm39 | 5.5-7.8 MB | 1.4-2.2 MB | 1.2-2.0 MB |
| T. gondii ME49 | 0.7-0.9 MB | 0.15-0.25 MB | 0.12-0.22 MB |
| P. falciparum 3D7 (opt.) | 0.4-0.6 MB | 0.10-0.16 MB | 0.08-0.15 MB |
| Starter total | ~13-17 MB | ~3.3-5 MB | ~2.7-4.5 MB |

## 4. Totals (all estimates)

Assumption: ~22-28 B/gene gzipped, one table per genome. Average vertebrate gene count ~28k (est.; most non-model Ensembl annotations are 18-30k, outliers like human/mouse at 78k). Many Ensembl Genomes entries are strains/cultivars (e.g. 26 new Avena genomes in release 116), so species counts are about half of genome counts.

| Scope | Genomes | Genes (est.) | Size (gz, est.) |
|---|---|---|---|
| All Ensembl vertebrates/model (~356 entries) | ~356 | ~10M | 0.2-0.3 GB |
| All NCBI RefSeq vertebrates (917 assemblies) | 917 | ~25-30M | 0.6-0.8 GB |
| Non-bacterial eukaryotes via Ensembl + EG: 356 + 267 + 1,499 + 236 + 386 | ~2,744 (about 1,500 species + vertebrates) | ~50M (EG protein-coding alone: 15.8M plants + 14.9M fungi + 2.5M protists + 6.4M metazoa = 39.7M; plus ~10M vertebrate) | ~1.1-1.5 GB |
| Same via NCBI RefSeq (2,478 annotated eukaryote assemblies) | 2,478 | ~60M (est.) | ~1.4-1.8 GB |
| One representative per species only | ~1,500-1,800 | ~35M | ~0.8-1.0 GB |

Keeping releases over time:
- Starter set: about 4-5 MB per release x 2-3 releases/yr = ~10-15 MB/yr, ~100-150 MB over ten years. Negligible.
- All eukaryotes, store every release in full: 1.2 GB x 3 = ~3.6 GB/yr.
- With content-addressed dedup (skip a table whose sha256 is unchanged): Ensembl Genomes 63 had zero updated annotations and zero updated assemblies in all four eukaryote divisions, so growth is dominated by new genomes. Guess ~0.3-0.6 GB/yr (est., high uncertainty). Dedup must compare table content, not file mtime.
- At ~100 KB median per table (non-model), file counts matter more than bytes: ~2,700 files/release before dedup. Plan a catalog index plus per-genome files, not one big archive.

## 5. Automation sketch

Nightly job per source adapter: (1) fetch the release signal, (2) compare with `catalog.json`, (3) for new or changed genomes, fetch, build, hash, publish; (4) update the catalog.

| Source | Check | Build |
|---|---|---|
| Ensembl / EG | `info/data` and `info/eg_version` (or, after the platform move, whatever beta.ensembl.org exposes; confirm first). Diff `new_genomes.txt`, `updated_*.txt`, `removed_genomes.txt` per division. | Stream `gff3/<species>/*.chr.gff3.gz`, keep `gene` rows (`gene`, `ncRNA_gene`, `pseudogene` types), parse `ID, Name, biotype, description`, strip `[Source:...]` into `description_source`. |
| GENCODE | List FTP for new `release_NN` (human) and `release_MNN` (mouse). | Use only if Ensembl is not the table source. Validate `gene_type` against Ensembl `biotype`. |
| VEuPathDB | HEAD probe `release-<N+1>` file for each hosted organism; poll news page weekly. | Parse GFF gene rows: `ID`, `description`, `Name`/product, gene type, chromosome. Keep the ToxoDB release number in the catalog. |
| NCBI | Hash `gene_info.gz` per taxon (daily file, content may not change); RefSeq `RELEASE_NUMBER`; Datasets API annotation date. | Map columns: GeneID, Symbol, description, type_of_gene, chromosome. Use when Ensembl lacks the organism or for cross-checking. |
| MyGene | `v3/metadata` build version. | Not a build source; runtime fallback only. |

Build rules: normalise to UTF-8 TSV with a fixed header and sorted rows (byte-reproducible), strip version suffixes into a separate `gene_id_version` column if wanted, write Parquet from the same frame, gzip with `-n -9`, sha256 both files. Reject builds where the gene count drops more than ~10% against the previous release (flag for review). Store `source_url` and the upstream file checksum (Ensembl `CHECKSUMS` file).

Catalog entry (one per genome x source x release):

| Field | Example / note |
|---|---|
| `genome` | assembly accession + name, e.g. `GCF_000001405.40`, `GRCh38.p14` |
| `organism` | scientific name, NCBI taxid, common name |
| `source` | `ensembl` / `ensembl-genomes` / `gencode` / `veupathdb` / `ncbi` |
| `source_release` | e.g. `ensembl-116`, `gencode-50`, `toxodb-71`, `ncbi-gene-2026-12-18`; plus release date |
| `gene_count` | integer; also counts per biotype (optional) |
| `files[]` | `{format: tsv.gz\|parquet, url, size_bytes, sha256}` |
| `columns` | schema version + column list |
| `licence` | short text + upstream terms URL + required attribution string |
| `built_at`, `builder_version` | reproducibility |
| `supersedes` | previous entry id (for release history; unchanged tables point to the same sha256) |

## 6. Open items before building

1. Check whether Ensembl FTP/REST keep updating after 116 or move to beta.ensembl.org. This decides the whole Ensembl adapter.
2. Verify the Ensembl GFF3 gene-line attributes (`description`, `biotype`, `Name`) on a real file; I relied on the known format.
3. Get a ToxoDB file listing and confirm the GFF attributes and whether downloads need a login. Ask VEuPathDB for a written reuse statement.
4. Confirm the Ensembl mouse 116 gene count against GENCODE M39 (78,289).
