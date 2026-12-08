# The birds demo as a static site. Build demo/birds/site first with demo/birds/build.sh.
FROM nginx:1.29-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY site /site
EXPOSE 8080
