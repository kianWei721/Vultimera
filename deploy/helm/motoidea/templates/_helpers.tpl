{{- define "motoidea.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "motoidea.fullname" -}}
{{- printf "%s-%s" .Release.Name (include "motoidea.name" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "motoidea.labels" -}}
app.kubernetes.io/name: {{ include "motoidea.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}
