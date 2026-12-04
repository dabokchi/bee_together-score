/**
 * 비투게더(Bee Together) 보드판 사진 인식 중계 서버 (Google Apps Script) — v2
 *
 * v2 (2026-12-04): Gemini가 순간 과부하로 503("high demand")을 돌려줄 때
 *   - 같은 모델로 짧게 쉬었다 1회 더 시도하고,
 *   - 그래도 안 되면 다음 모델로 자동 폴백합니다.
 *   성공 응답에는 어떤 모델로 읽었는지(model)가 함께 담깁니다.
 *
 * [설정 방법]
 * 1. script.google.com 에서 기존 프로젝트를 열고 이 코드 전체로 덮어쓰기
 * 2. 왼쪽 톱니바퀴(프로젝트 설정) -> 스크립트 속성 -> GEMINI_API_KEY 가 그대로 있는지 확인
 * 3. 오른쪽 위 [배포] -> [배포 관리] -> 연필(수정) -> 버전: 새 버전 -> [배포]
 *    (저장만 하고 배포하지 않으면 라이브 /exec 는 예전 코드 그대로입니다)
 * 4. 기존 웹 앱 URL(/exec)은 그대로 쓰면 됩니다. 주소가 바뀌면 index.html 의 VISION_URL 도 바꿔야 합니다.
 *
 * [알아둘 점]
 * - 액세스 권한은 '모든 사용자'여야 사이트에서 부를 수 있습니다.
 * - 무료 등급은 한도 초과 시 오류로 멈출 뿐 결제되지 않습니다.
 */

// 앞에서부터 시도하고, 과부하·오류면 다음 모델로 넘어갑니다.
// gemini-3.5-flash-lite 만 실제 동작이 확인된 모델이고, 나머지는 후보입니다(없는 모델이면 404로 즉시 건너뜀).
var MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash'];
var MODEL_TRIES = 2;                        // 모델당 시도 횟수
var RETRY_WAIT_MS = 900;                    // 재시도 전 대기(모델 안에서만)
var TRANSIENT = [429, 500, 502, 503, 504];  // 잠시 뒤 풀릴 수 있는 오류

function doPost(e) {
  try {
    var apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
    if (!apiKey) {
      return jsonResponse({ ok: false, error: 'GEMINI_API_KEY가 스크립트 속성에 설정되지 않았습니다.' });
    }

    var body = JSON.parse(e.postData.contents);
    var imageBase64 = body.imageBase64;
    var mimeType = body.mimeType || 'image/jpeg';
    if (!imageBase64) {
      return jsonResponse({ ok: false, error: '이미지 데이터가 없습니다.' });
    }

    var prompt = [
      '이 사진은 정육각형 37칸(위에서부터 행별 칸 수: 4, 5, 6, 7, 6, 5, 4) 보드게임 "비투게더" 게임판입니다.',
      '각 칸에는 타일이 1개씩 놓여 있습니다. 위에서 아래로 7개 행(row0~row6), 각 행은 왼쪽에서 오른쪽 순서로 모든 37칸을 판독하세요.',
      '색상(color) 4종: Y(노랑), B(파랑), R(빨강), G(초록)',
      '타일 종류(type) 5종:',
      '- F: 꽃 (숫자 0)',
      '- W: 일벌 (날개 달린 작은 벌, 숫자 1)',
      '- L: 애벌레 (구부러진 애벌레, 숫자 2)',
      '- E: 환경행동 (지구본+화살표, 숫자 3)',
      '- Q: 여왕벌 (왕관 쓴 벌, 숫자 3)',
      '반드시 아래 JSON 형식으로만 응답하세요:',
      '{"rows":[[{"color":"B","type":"F"},...], ...]}',
      '각 행의 길이는 정확히 [4, 5, 6, 7, 6, 5, 4] 여야 합니다.'
    ].join('\n');

    var attempts = 0, last = null, transientErr = null;
    for (var i = 0; i < MODELS.length; i++) {
      for (var t = 0; t < MODEL_TRIES; t++) {
        attempts++;
        var r = askGemini(MODELS[i], apiKey, prompt, imageBase64, mimeType);
        if (r.ok) {
          return jsonResponse({ ok: true, board: r.board, model: MODELS[i], attempts: attempts });
        }
        last = r;
        if (!transientErr && TRANSIENT.indexOf(r.status) >= 0) transientErr = r;
        // 설정·요청 자체의 문제면 다른 모델을 불러도 같다 — 바로 돌려준다.
        if (r.status === 400 || r.status === 401 || r.status === 403 || r.status === 404) break;
        if (t < MODEL_TRIES - 1) {
          Utilities.sleep(RETRY_WAIT_MS * (t + 1));
        }
      }
      if (last && (last.status === 400 || last.status === 401 || last.status === 403)) break;
    }

    var finalErr = transientErr || last || { status: 503, detail: '' };
    var status = finalErr.status || 503;
    var transient = TRANSIENT.indexOf(status) >= 0;
    return jsonResponse({
      ok: false,
      error: 'Gemini API 오류 (' + status + ')',
      detail: finalErr.detail || '',
      retryable: transient,
      modelsTried: MODELS,
      attempts: attempts
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err), retryable: true });
  }
}

// 한 모델로 한 번 호출한다. {ok:true, board} 또는 {ok:false, status, detail}
function askGemini(model, apiKey, prompt, imageBase64, mimeType) {
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(apiKey);
  var payload = {
    contents: [{
      parts: [
        { text: prompt },
        { inlineData: { mimeType: mimeType, data: imageBase64 } }
      ]
    }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json'
    }
  };

  var res;
  try {
    res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
  } catch (err) {
    return { ok: false, status: 503, detail: 'Apps Script 통신 오류: ' + String(err) };
  }

  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code !== 200) {
    return { ok: false, status: code, detail: text };
  }

  var parsed, outText, boardData;
  try {
    parsed = JSON.parse(text);
    outText = parsed.candidates[0].content.parts[0].text;
    boardData = JSON.parse(outText);
  } catch (err) {
    return { ok: false, status: 502, detail: '판독 결과 형식 오류: ' + String(err) };
  }
  if (!boardData || !boardData.rows || boardData.rows.length !== 7) {
    return { ok: false, status: 502, detail: '판독 결과가 37칸 형식이 아닙니다.' };
  }
  return { ok: true, board: boardData };
}

function doGet() {
  return jsonResponse({ ok: true, service: 'bee-together-vision-proxy', version: 2, models: MODELS });
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
