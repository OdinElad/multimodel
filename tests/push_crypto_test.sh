#!/bin/sh
# The Web Push encryption of server/push_lib.php against the worked example in RFC 8291, appendix A, and a real round trip.
# Usage: sh tests/push_crypto_test.sh   (needs php-cli with openssl)
cd "$(dirname "$0")/../server" && exec php -r '
require "push_lib.php"; $bad=0; function ok($c,$m){global $bad; echo $c?"ok   ":"FAIL ",$m,"\n"; if(!$c)$bad=1;}
// A PEM key from the raw private and public parts (SEC1)
function pem($d,$q){$der=hex2bin("30770201010420").b64u_dec($d).hex2bin("a00a06082a8648ce3d030107a144034200").b64u_dec($q);return openssl_pkey_get_private("-----BEGIN EC PRIVATE KEY-----\n".chunk_split(base64_encode($der),64,"\n")."-----END EC PRIVATE KEY-----\n");}
// What the browser does: open the message with its own private key
function dec($body,$key,$auth){$salt=substr($body,0,16);$l=ord($body[20]);$as=substr($body,21,$l);$ct=substr($body,21+$l);
  $sh=openssl_pkey_derive(openssl_pkey_get_public(p256_raw_to_pem($as)),$key,32);$ikm=hash_hmac("sha256","WebPush: info\0".p256_public_raw($key).$as."\x01",hash_hmac("sha256",$sh,b64u_dec($auth),true),true);$prk=hash_hmac("sha256",$ikm,$salt,true);
  $p=openssl_decrypt(substr($ct,0,-16),"aes-128-gcm",substr(hash_hmac("sha256","Content-Encoding: aes128gcm\0\x01",$prk,true),0,16),OPENSSL_RAW_DATA,substr(hash_hmac("sha256","Content-Encoding: nonce\0\x01",$prk,true),0,12),substr($ct,-16));
  return $p===false?null:rtrim($p,"\x02");}
$ua="BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";$au="BTBZMqHH6r4Tts7J_aSIgg";$msg="When I grow up, I want to be a watermelon";
$as=pem("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw","BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
$want="DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";
ok(b64u_enc(webpush_encrypt($msg,$ua,$au,$as,b64u_dec("DGv6ra1nlYgDCS1FRnbzlw")))===$want,"RFC 8291 appendix A: the same bytes");
$k=openssl_pkey_new(["curve_name"=>"prime256v1","private_key_type"=>OPENSSL_KEYTYPE_EC]);$pub=b64u_enc(p256_public_raw($k));$a=b64u_enc(random_bytes(16));$t=json_encode(["title"=>"גשם מתחיל","body"=>str_repeat("שלום ",60)],JSON_UNESCAPED_UNICODE);
$x=webpush_encrypt($t,$pub,$a);$y=webpush_encrypt($t,$pub,$a);
ok(dec($x,$k,$a)===$t,"a Hebrew message: the browser side reads it back");ok($x!==$y&&dec($y,$k,$a)===$t,"every message gets its own key and salt");
$e=0;try{webpush_encrypt("x","AAAA",$a);}catch(InvalidArgumentException $q){$e=1;}ok($e===1,"broken subscription keys are refused");
$v=vapid_generate();$h=vapid_header("https://fcm.googleapis.com/fcm/send/x",$v["private_pem"],$v["public_b64u"],"mailto:a@example.com");
preg_match("/^vapid t=([^.]+\.[^.]+)\.([^,]+), k=(.+)$/",$h,$m);$raw=b64u_dec($m[2]);$int=function($b){$b=ltrim($b,"\0");if(ord($b[0])&0x80)$b="\0".$b;return "\x02".chr(strlen($b)).$b;};$s=$int(substr($raw,0,32)).$int(substr($raw,32));
ok(openssl_verify($m[1],"\x30".chr(strlen($s)).$s,p256_raw_to_pem(b64u_dec($m[3])),OPENSSL_ALGO_SHA256)===1,"VAPID signature is valid");
$c=json_decode(b64u_dec(explode(".",$m[1])[1]),true);ok($c["aud"]==="https://fcm.googleapis.com"&&$c["exp"]<=time()+86400&&$c["exp"]>time(),"VAPID: right service, valid for less than a day");
echo $bad?"SOME FAILED\n":"ALL OK\n";exit($bad);'
