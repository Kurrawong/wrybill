import landCover from '../../../examples/land-cover.ttl?raw';
import rockTypes from '../../../examples/rock-types.ttl?raw';
import boreholes from '../../../examples/boreholes.ttl?raw';
import boreholesData from '../../../examples/boreholes-data.ttl?raw';
import dairy from '../../../examples/dairy.ttl?raw';
import sites from '../../../examples/sites.ttl?raw';

export interface Example {
  id: string;
  label: string;
  text: string;
}

export const EXAMPLES: Example[] = [
  { id: 'rock-types', label: 'Rock types', text: rockTypes },
  { id: 'land-cover', label: 'Land cover (en, fr)', text: landCover },
  { id: 'boreholes', label: 'Boreholes (ontology)', text: boreholes },
  // The ontology and data for it in one document, for the model view's Both and for path fields.
  { id: 'boreholes-data', label: 'Boreholes with data', text: `${boreholes}\n${boreholesData}` },
  { id: 'dairy', label: 'Dairy products (guide terms)', text: dairy },
  { id: 'sites', label: 'Field sites (data)', text: sites },
];

/** A vocabulary held elsewhere, offered as a Try chip on the Open screen. */
export interface Remote {
  label: string;
  url: string;
}

/**
 * Public SPARQL endpoints that hold SKOS concept schemes, accept a form-encoded POST and send
 * Access-Control-Allow-Origin. Found in KurrawongAI's repositories and checked on 2026-11-03.
 */
export const ENDPOINTS: Remote[] = [
  { label: 'Geoscience Australia', url: 'https://ga-api.vocabs.ga.gov.au/sparql' },
  { label: 'CGI', url: 'https://cgi-api.vocabs.ga.gov.au/sparql' },
  { label: 'ICSM', url: 'https://icsm-api.qlocation.information.qld.gov.au/sparql' },
  { label: 'SARIG', url: 'https://vocabularies.sarig.sa.gov.au/sparql' },
  { label: 'BGS', url: 'https://data.bgs.ac.uk/sparql' },
  { label: 'OGC definitions', url: 'https://defs-hosted.opengis.net/fuseki-hosted/sparql' },
  { label: 'Indigenous Data Network', url: 'https://api.idnau.org/sparql' },
];

/**
 * Turtle files on raw GitHub: SKOS vocabularies from public KurrawongAI repositories, and the
 * OSTrails FAIR testing ontology.
 */
export const VOCAB_URLS: Remote[] = [
  { label: 'GCMD science keywords', url: 'https://raw.githubusercontent.com/kurrawong/detsi-vocabs/main/vocabs/gcmd-sciencekeywords.ttl' },
  { label: 'Seabed geomorphology', url: 'https://raw.githubusercontent.com/kurrawong/ga-vocabs-editor/main/data/vocabs/SeabedGeomorphologySettings.ttl' },
  { label: 'SA commodity codes', url: 'https://raw.githubusercontent.com/kurrawong/gssa-vocabs/main/vocabularies/commodity-codes.sa.ttl' },
  { label: 'Country codes', url: 'https://raw.githubusercontent.com/kurrawong/ga-vocabs-editor/main/data/vocabs/CountryCodes.ttl' },
  { label: 'FAIR testing resources', url: 'https://raw.githubusercontent.com/OSTrails/FAIR_testing_resource_vocabulary/refs/heads/main/release/1.3.0/ontology.ttl' },
];
