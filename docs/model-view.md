# The model view

The Model page (`/model`) draws the classes in a source as an entity diagram: each class as a box listing its attributes and their datatypes, with links between classes for the properties whose values are other resources, and subclasses joined to their superclasses by a hollow arrow. Cardinality is not shown. [packages/core/src/model.ts](../packages/core/src/model.ts) reads and draws the model, and [packages/app/src/model.ts](../packages/app/src/model.ts) is the page.

The **Model** link in the top bar shows when the source has an ontology or typed resources.

## Three readings

| Reading | From | What it shows |
| --- | --- | --- |
| Declared | The source's ontology, read with `wrybill-ontology` | Each `owl:Class` and `rdfs:Class`. A property whose domain is the class, or a union that includes it, is an attribute, or a link when its range is a class of the ontology. A restriction with a named class as its filler (`at site some Site`) is a link. An `owl:oneOf` enumeration, or individuals typed `owl:NamedIndividual`, are listed as the class's values. SHACL node shapes add their target class, and each property shape becomes an attribute (`sh:datatype`) or a link (`sh:class`). |
| In the data | A sample of up to 200 instances of each of the 40 classes with the most instances, read with `wrybill-class-profile` and `wrybill-class-links` | Each property the instances use, with how many of the sampled instances have it. Values that are typed resources make a link to each type; any other values make an attribute, with the kinds of value seen (`decimal`, `text`, `IRI`). A link to SKOS concepts is drawn to the scheme they are in, like a lookup table. Classes that describe models themselves (RDF, RDFS, OWL, SKOS and SHACL) are left out. This draws a model for data that has no ontology at all. |
| Both | Both of the above | The declared model, with each instance counted for its class and every superclass. An attribute or link the data uses but the ontology does not declare is marked + in the warning colour. A declared attribute or link the sample never uses is struck out. A declared class with no instances is faded. When a link's values are concepts, the declared range class is joined to their scheme by a dotted line. Labels and notes (`rdfs:label`, `skos:prefLabel`, `dcterms:title` and the like) are never marked as undeclared. |

Both is a quick data quality check: in the Boreholes example it shows that `collarElevation` is used but not declared, that `takenFrom` links samples to intervals without being declared, that nothing has a sample, that Water bore has no instances, and that people and organisations have a `name` although the ontology declares `name` only on Feature.

The **Boreholes with data** example holds the Boreholes ontology and made-up data for it in one document ([examples/boreholes-data.ttl](../examples/boreholes-data.ttl)), so all three readings can be tried in the page. From an endpoint, the ontology must be declared in a named graph, as for the Document page.

## The page

- The diagram is laid out by ELK, the same layered layout as the canvas, with superclasses above their subclasses and links routed at right angles. The zoom buttons scale it.
- Clicking a class selects it. The panel then shows its superclasses, IRI and instance count, each attribute with its range and the share of sampled instances that have it, and its links in both directions, each a link to the class at the other end. **Table of N** opens the class's instances in List; for a scheme, **Open the scheme** opens it on the canvas.
- The **View** menu lists the standard views of the same source: the entity diagram, the class hierarchy on the canvas, the ontology document, each concept scheme, and an instance table for the selected class. Below them are the views saved for the source.
- **Export** writes the diagram as an SVG file with its own colours, or as a Mermaid `classDiagram` to paste into documents. In Mermaid, an undeclared attribute is prefixed `+`, an unused one `~`, and an undeclared link is drawn dashed (`..>`).

The models are read once per source and kept while moving between pages. Reading the source again, or opening another one, reads them afresh.
