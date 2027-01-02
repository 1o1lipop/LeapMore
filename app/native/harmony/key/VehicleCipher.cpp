// Native-only, one ephemeral exchange per GATT connection. Reuse the exact
// GmSSL vehicle adapter shipped on iOS. Session keys never enter ArkWeb.
#ifdef LEAPMORE_NODE_TEST
#include <node_api.h>
#else
#include <napi/native_api.h>
#endif
#include <openssl/crypto.h>
#include <openssl/ec.h>
#include <openssl/evp.h>
#include <openssl/rand.h>
#include <openssl/sha.h>
#include <cstring>
#include <memory>
#include <vector>
extern "C" {
#include "VehicleSM.h"
}

namespace {
struct Bytes {
    uint8_t *p = nullptr;
    size_t n = 0;
    bool read(napi_env env, napi_value v, size_t max) {
        napi_typedarray_type type;
        void *data = nullptr;
        if (napi_get_typedarray_info(env, v, &type, &n, &data, nullptr, nullptr) != napi_ok ||
            type != napi_uint8_array || !data || !n || n > max) return false;
        p = static_cast<uint8_t *>(data);
        return true;
    }
};

napi_value failure(napi_env env) {
    napi_throw_error(env, "KEY_CIPHER", "Invalid vehicle certificate or message");
    return nullptr;
}
napi_value output(napi_env env, const uint8_t *p, size_t n) {
    napi_value buffer, value;
    void *raw = nullptr;
    if (napi_create_arraybuffer(env, n, &raw, &buffer) != napi_ok ||
        napi_create_typedarray(env, napi_uint8_array, n, buffer, 0, &value) != napi_ok) return failure(env);
    memcpy(raw, p, n);
    return value;
}
struct Secrets {
    uint8_t shared[32] = {}, selector[32] = {}, input[37] = {}, hash[32] = {};
    ~Secrets() { OPENSSL_cleanse(this, sizeof(*this)); }
};
struct Link {
    uint8_t key[16] = {}, iv[16] = {}, header[69] = {};
    bool sm = false, open = false;
    void close() {
        OPENSSL_cleanse(key, sizeof(key));
        OPENSSL_cleanse(iv, sizeof(iv));
        open = false;
    }
    ~Link() { close(); }

    bool exchange(const Bytes &peer, uint8_t *shared) {
        if (sm) {
            LMVehiclePoint point = {};
            return lm_sm_peer(peer.p, peer.n, &point) && lm_sm_exchange(&point, header + 4, shared);
        }
        if (peer.n != 65 || peer.p[0] != 4) return false;
        using Key = std::unique_ptr<EC_KEY, decltype(&EC_KEY_free)>;
        Key local(EC_KEY_new_by_curve_name(NID_X9_62_prime256v1), EC_KEY_free);
        Key remote(EC_KEY_new_by_curve_name(NID_X9_62_prime256v1), EC_KEY_free);
        if (!local || !remote || EC_KEY_generate_key(local.get()) != 1 ||
            EC_KEY_oct2key(remote.get(), peer.p, peer.n, nullptr) != 1 || EC_KEY_check_key(remote.get()) != 1) return false;
        return EC_POINT_point2oct(EC_KEY_get0_group(local.get()), EC_KEY_get0_public_key(local.get()),
            POINT_CONVERSION_UNCOMPRESSED, header + 4, 65, nullptr) == 65 &&
            ECDH_compute_key(shared, 32, EC_KEY_get0_public_key(remote.get()), local.get(), nullptr) == 32;
    }
    bool digest(const uint8_t *p, size_t n, uint8_t *hash) {
        if (sm) { lm_sm_digest(p, n, hash); return true; }
        return SHA256(p, n, hash) != nullptr;
    }
    bool init(const Bytes &vin, const Bytes &peer, const Bytes &card) {
        if (vin.n != 17 || card.n < 80) return false;
        Secrets tmp;
        if (RAND_bytes(header, 4) != 1 || !exchange(peer, tmp.shared)) return false;
        memcpy(tmp.input, header, 4);
        for (size_t i = 0; i < vin.n; ++i) tmp.input[4+i] = vin.p[vin.n-1-i];
        if (!digest(tmp.input, 4 + vin.n, tmp.selector)) return false;
        memcpy(tmp.input, card.p + (tmp.selector[0] >> 4) * 5, 5);
        memcpy(tmp.input + 5, tmp.shared, 32);
        if (!digest(tmp.input, sizeof(tmp.input), tmp.hash)) return false;
        const char *alphabet = "0123456789abcdef";
        for (int i = 0; i < 8; ++i) {
            key[2*i] = alphabet[tmp.hash[i] >> 4]; key[2*i+1] = alphabet[tmp.hash[i] & 15];
            iv[2*i] = alphabet[tmp.hash[24+i] >> 4]; iv[2*i+1] = alphabet[tmp.hash[24+i] & 15];
        }
        open = true;
        return true;
    }
    bool crypt(bool encrypt, const Bytes &input, uint8_t *out, size_t *used) {
        if (!open || (!encrypt && input.n % 16)) return false;
        if (sm) return lm_sm_crypt(encrypt, key, iv, input.p, input.n, out, input.n + 16, used);
        std::unique_ptr<EVP_CIPHER_CTX, decltype(&EVP_CIPHER_CTX_free)> ctx(EVP_CIPHER_CTX_new(), EVP_CIPHER_CTX_free);
        int a = 0, b = 0;
        if (!ctx || EVP_CipherInit_ex(ctx.get(), EVP_aes_128_cbc(), nullptr, key, iv, encrypt) != 1 ||
            EVP_CipherUpdate(ctx.get(), out, &a, input.p, static_cast<int>(input.n)) != 1 ||
            EVP_CipherFinal_ex(ctx.get(), out+a, &b) != 1) return false;
        *used = static_cast<size_t>(a+b);
        return true;
    }
};
void dispose(napi_env, void *ptr, void *) { delete static_cast<Link *>(ptr); }
napi_value transform(napi_env env, napi_callback_info info) {
    napi_value self, args[2];
    size_t count = 2;
    void *ptr = nullptr;
    bool encrypt = false;
    Bytes input;
    if (napi_get_cb_info(env, info, &count, args, &self, nullptr) != napi_ok || count != 2 ||
        napi_unwrap(env, self, &ptr) != napi_ok || !ptr || napi_get_value_bool(env, args[0], &encrypt) != napi_ok ||
        !input.read(env, args[1], 65535)) return failure(env);
    std::vector<uint8_t> out(input.n + 16);
    size_t used = 0;
    bool ok = static_cast<Link *>(ptr)->crypt(encrypt, input, out.data(), &used);
    napi_value result = ok && used && used <= out.size() ? output(env, out.data(), used) : failure(env);
    OPENSSL_cleanse(out.data(), out.size());
    return result;
}
napi_value closeLink(napi_env env, napi_callback_info info) {
    napi_value self, result;
    void *ptr = nullptr;
    if (napi_get_cb_info(env, info, nullptr, nullptr, &self, nullptr) != napi_ok ||
        napi_unwrap(env, self, &ptr) != napi_ok || !ptr) return failure(env);
    static_cast<Link *>(ptr)->close();
    napi_get_undefined(env, &result);
    return result;
}
} // namespace

napi_value OpenVehicleCipher(napi_env env, napi_callback_info info) {
    size_t count = 4;
    napi_value args[4], obj;
    Bytes vin, peer, card;
    std::unique_ptr<Link> link(new Link());
    if (napi_get_cb_info(env, info, &count, args, nullptr, nullptr) != napi_ok || count != 4 ||
        napi_get_value_bool(env, args[0], &link->sm) != napi_ok || !vin.read(env, args[1], 17) ||
        !peer.read(env, args[2], 65536) || !card.read(env, args[3], 4096) || !link->init(vin, peer, card) ||
        napi_create_object(env, &obj) != napi_ok) return failure(env);
    napi_value prefix = output(env, link->header, sizeof(link->header));
    if (!prefix) return nullptr;
    napi_property_descriptor properties[] = {
      {"prefix", nullptr, nullptr, nullptr, nullptr, prefix, napi_default, nullptr},
      {"transform", nullptr, transform, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"close", nullptr, closeLink, nullptr, nullptr, nullptr, napi_default, nullptr}
    };
    if (napi_define_properties(env, obj, 3, properties) != napi_ok ||
        napi_wrap(env, obj, link.get(), dispose, nullptr, nullptr) != napi_ok) return failure(env);
    link.release();
    return obj;
}

#ifdef LEAPMORE_NODE_TEST
NAPI_MODULE_INIT() {
    napi_value fn;
    napi_create_function(env, "open", NAPI_AUTO_LENGTH, OpenVehicleCipher, nullptr, &fn);
    return fn;
}
#endif
