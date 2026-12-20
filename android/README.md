# Treino MD — Wrapper Android (Kotlin)

Wrapper Android enxuto (`com.treinomd.app`, `minSdk 24`, `targetSdk 35`) que empacota automaticamente o PWA da raiz do repositório no momento do build Gradle (`syncPwaAssets`), sem duplicar arquivos web no Git.

---

## 1. Gerar sua keystore de release (uma única vez)

No terminal (com JDK instalado):

```bash
keytool -genkeypair -v \
  -keystore treino-md-release.keystore \
  -alias treino-md \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000
```

> Guarde o arquivo `.keystore` e as senhas em local seguro. **Nunca** faça commit da keystore (`.gitignore` já bloqueia `*.keystore`, `*.jks` e `keystore.properties`).

Converta a keystore para Base64:

- **Linux / macOS:**
  ```bash
  base64 -w 0 treino-md-release.keystore
  ```
- **Windows (PowerShell):**
  ```powershell
  [Convert]::ToBase64String([IO.File]::ReadAllBytes("treino-md-release.keystore")) | Set-Clipboard
  ```

Cadastre os 4 secrets no GitHub em **Settings → Secrets and variables → Actions**:

| Secret | Valor |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Conteúdo Base64 da keystore |
| `ANDROID_KEYSTORE_PASSWORD` | Senha da keystore |
| `ANDROID_KEY_ALIAS` | Alias da chave (ex.: `treino-md`) |
| `ANDROID_KEY_PASSWORD` | Senha da chave |

---

## 2. Gerar um APK pelo GitHub Actions

- **Release automática por tag:**
  ```bash
  git tag v1.0
  git push origin v1.0
  ```
  O workflow `.github/workflows/android-apk.yml` roda `node --test tests.mjs`, gera `TreinoMD-1.0.apk` e publica na aba **Releases** (e como artifact).

- **Build manual:** vá em **Actions → Build Android APK → Run workflow** (opcionalmente informando `version_name`).

> Enquanto os 4 secrets não estiverem configurados, o workflow gera automaticamente um APK **debug** funcional para você testar imediatamente.

---

## 3. Compilar localmente (opcional)

Requer JDK 17 e Android SDK (`compileSdk 35`):

```bash
cd android
./gradlew assembleRelease -PversionName=1.0 -PversionCode=1
```

Para assinar localmente, crie `android/keystore.properties` (ignorado pelo Git):

```properties
storeFile=/caminho/para/treino-md-release.keystore
storePassword=SUA_SENHA
keyAlias=treino-md
keyPassword=SUA_SENHA
```
