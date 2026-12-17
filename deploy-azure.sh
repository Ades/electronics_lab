#!/bin/sh
# Deploy Electronics Lab to Azure App Service: https://ellab-001-app-prod-mau.azurewebsites.net/
# Builds the image in the cloud (ACR Tasks, no local Docker needed), pushes it to the
# dvmtcrprodmau registry, and points the web app at it. The app pulls the image with its
# system-assigned managed identity (it has AcrPull on the registry).
# The container (Dockerfile) is one Node process serving the site and the progress API on port 8080.
# Its database URL is the app setting DATABASE_URL, set once (kept in Azure, never in the image):
#   DATABASE_URL=postgresql://USER:PASSWORD@postgres.mau.se:55432/aq5772 ./deploy-azure.sh
# Needs: az login with access to the ts-production-dvmt subscription.
set -e
cd "$(dirname "$0")"

RG=dvmt-rg-prod
APP=ellab-001-app-prod-mau
ACR=dvmtcrprodmau
TAG="$(git rev-parse --short HEAD)$(git diff --quiet HEAD -- index.html css js server Dockerfile .dockerignore || echo -dirty)"
IMAGE="$ACR.azurecr.io/electronics-lab:$TAG"

if [ -n "$DATABASE_URL" ]; then
  az webapp config appsettings set -g "$RG" -n "$APP" --settings DATABASE_URL="$DATABASE_URL" -o none
elif [ -z "$(az webapp config appsettings list -g "$RG" -n "$APP" --query "[?name=='DATABASE_URL'].name" -o tsv)" ]; then
  echo "The app has no DATABASE_URL setting: run once as  DATABASE_URL=postgresql://... ./deploy-azure.sh" >&2
  exit 1
fi

az acr build -r "$ACR" -t "electronics-lab:$TAG" -t electronics-lab:latest . --no-logs -o none
az webapp config set -g "$RG" -n "$APP" --generic-configurations '{"acrUseManagedIdentityCreds": true}' -o none
az webapp config container set -g "$RG" -n "$APP" --container-image-name "$IMAGE" -o none
az webapp config appsettings set -g "$RG" -n "$APP" --settings WEBSITES_PORT=8080 PGSCHEMA=electronics_lab -o none
az webapp restart -g "$RG" -n "$APP"
echo "Deployed $IMAGE: https://$APP.azurewebsites.net/"
