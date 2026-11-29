#!/bin/sh
# Deploy Electronics Lab to Azure App Service: https://ellab-001-app-prod-mau.azurewebsites.net/
# Builds the image in the cloud (ACR Tasks, no local Docker needed), pushes it to the
# dvmtcrprodmau registry, and points the web app at it. The app pulls the image with its
# system-assigned managed identity (it has AcrPull on the registry).
# Needs: az login with access to the ts-production-dvmt subscription.
set -e
cd "$(dirname "$0")"

RG=dvmt-rg-prod
APP=ellab-001-app-prod-mau
ACR=dvmtcrprodmau
TAG="$(git rev-parse --short HEAD)$(git diff --quiet HEAD -- index.html css js || echo -dirty)"
IMAGE="$ACR.azurecr.io/electronics-lab:$TAG"

az acr build -r "$ACR" -t "electronics-lab:$TAG" -t electronics-lab:latest . --no-logs -o none
az webapp config set -g "$RG" -n "$APP" --generic-configurations '{"acrUseManagedIdentityCreds": true}' -o none
az webapp config container set -g "$RG" -n "$APP" --container-image-name "$IMAGE" -o none
az webapp config appsettings set -g "$RG" -n "$APP" --settings WEBSITES_PORT=80 -o none
az webapp restart -g "$RG" -n "$APP"
echo "Deployed $IMAGE: https://$APP.azurewebsites.net/"
