# jena-facet test server

A Fuseki config with two Lucene indexes over one dataset, for trying the Backend search and Lucene search pages:

- `instances` indexes 300 `ex:Sample` resources from `samples.ttl`. Each sample has an identifier (edge-n-gram prefix field), rock types, a land cover class, a site and a year.
- `vocab` indexes the `skos:Concept`s of `../rock-types.ttl` and `../land-cover.ttl`, with a `scheme` facet and an edge-n-gram label field for typeahead.

The sample values for rock type and land cover are concept IRIs from those two vocabularies.

## Run it

These steps use the `ghcr.io/kurrawong/fuseki-lucene-shacl` image. Run them from this directory.

1. Start the server with a volume for its data:

   ```bash
   docker run -d --name wrybill-jf -p 127.0.0.1:3399:3030 -v wrybill-jf-data:/data -v "$PWD/config.ttl:/config.ttl:ro" ghcr.io/kurrawong/fuseki-lucene-shacl:sha-e2f4b0d
   ```

2. Load the data:

   ```bash
   for f in ../rock-types.ttl ../land-cover.ttl samples.ttl; do curl -X POST -H 'Content-Type: text/turtle' --data-binary @$f 'http://localhost:3399/samples/data?default'; done
   ```

3. Rebuild both indexes offline. As of image `sha-e2f4b0d`, a live write commits only the first index in `text:indexes`, so `vocab` stays empty until this step.

   ```bash
   docker stop wrybill-jf && docker run --rm -v wrybill-jf-data:/data -v "$PWD/config.ttl:/config.ttl:ro" --entrypoint java ghcr.io/kurrawong/fuseki-lucene-shacl:sha-e2f4b0d -cp /fuseki/jena-fuseki-server.jar org.apache.jena.query.text.cmd.shacltextindexer --desc=/config.ttl && docker start wrybill-jf
   ```

4. In wrybill, connect to `http://localhost:3399/samples/sparql`.

On the Lucene search page, open Indexes and set Instance to `instances` and Reference to `vocab`. The page reads both indexes' configuration with `luc:config`, which both indexes here allow with `text:exposeConfig true`. Image `sha-e2f4b0d` predates `luc:config`. With that image, also paste or open `config.ttl` under Config file. The two selectors still pick the roles.

The Indexes pane and the form editor also show each index's figures from `luc:stats`: entity and document counts, size, and per field how many documents have a value and how many distinct terms it holds. Image `sha-e2f4b0d` predates `luc:stats` too, so with it no figures are shown.
