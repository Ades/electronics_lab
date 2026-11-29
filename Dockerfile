# Static site image: Caddy file server on port 80. Used by deploy-azure.sh.
FROM caddy:2-alpine
COPY index.html /srv/
COPY css /srv/css
COPY js /srv/js
EXPOSE 80
CMD ["caddy", "file-server", "--root", "/srv", "--listen", ":80"]
