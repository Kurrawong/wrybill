import landCover from '../../../examples/land-cover.ttl?raw';
import rockTypes from '../../../examples/rock-types.ttl?raw';
import boreholes from '../../../examples/boreholes.ttl?raw';

export interface Example {
  id: string;
  label: string;
  text: string;
}

export const EXAMPLES: Example[] = [
  { id: 'rock-types', label: 'Rock types', text: rockTypes },
  { id: 'land-cover', label: 'Land cover (en, fr)', text: landCover },
  { id: 'boreholes', label: 'Boreholes (ontology)', text: boreholes },
];
