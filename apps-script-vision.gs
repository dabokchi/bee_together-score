/**
 * 비투게더(Bee Together) 보드판 사진 인식 중계 서버 (Google Apps Script)
 *
 * [설정 방법]
 * 1. script.google.com 에서 새 프로젝트 생성 후 이 코드 전체 붙여넣기
 * 2. 왼쪽 톱니바퀴(프로젝트 설정) -> 스크립트 속성 -> 속성 추가:
 *    - 속성: GEMINI_API_KEY
 *    - 값: Google AI Studio(aistudio.google.com/apikey)에서 발급받은 키
 * 3. 오른쪽 위 [배포] -> [새 배포] -> 유형: 웹 앱
 *    - 다음 사용자 권한으로 실행: 나
 *    - 액세스 권한이 있는 사용자: 모든 사용자
 * 4. 생성된 웹 앱 URL(/exec)을 피클에게 전달!
 */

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

    var url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=' + encodeURIComponent(apiKey);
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

    var res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });

    var code = res.getResponseCode();
    var text = res.getContentText();
    if (code !== 200) {
      return jsonResponse({ ok: false, error: 'Gemini API 오류 (' + code + ')', detail: text });
    }

    var parsed = JSON.parse(text);
    var outText = parsed.candidates[0].content.parts[0].text;
    var boardData = JSON.parse(outText);
    return jsonResponse({ ok: true, board: boardData });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  }
}

function doGet() {
  return jsonResponse({ ok: true, service: 'bee-together-vision-proxy' });
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
