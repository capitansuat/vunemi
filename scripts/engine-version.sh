# The llama.cpp release Vunemi's model engine is built from, in one place:
# build-engine.sh builds it, package.sh puts it into the app.
# v1.1.1 (4 Dec 2026): the first stable release that loads Qwen 4 (llama.cpp
# PR #33626); b12633, before it, refused its tokenizer. Inkling 2 (PR #32694)
# has been in since b12633.
engine_tag="${VUNEMI_ENGINE_TAG:-v1.1.1}"
engine_commit="${VUNEMI_ENGINE_COMMIT:-1579b02545274244eb159d204218d8dfab37baf0}"
