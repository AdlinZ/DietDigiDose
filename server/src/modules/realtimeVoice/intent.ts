/** Keep continuous and push-to-talk commands on the same, conservative grammar. */
export function parseCookingVoiceIntent(text: string) {
  const writeVerb = /保存|记录|添加|新增|创建|制定|生成|修改|更新|删除|扣减|清空|打卡|完成/;
  const businessObject = /餐单|采购|购物|库存|饮食|健康|体重|饮水|厨具|菜谱|食材|烹饪/;
  if (/删除|扣减库存|记录饮食|打卡|完成烹饪|清空/.test(text) || (writeVerb.test(text) && businessObject.test(text)))
    return { intent: "confirmation_required", action: "PERSISTENT_WRITE",
      message: "未执行语音中的修改。请在对应页面核对内容并手动确认。" };

  // STT can return a question, a negation or our own acknowledgement. Only
  // complete commands can move the recipe or timer. Keep question marks.
  const command = text.replace(/\s+/gu, "").replace(/[，。！!,.]+$/u, "")
    .replace(/^(?:请帮我|帮我|请)/u, "").replace(/吧$/u, "");
  if (/^(?:返回|回到)?上一步$/u.test(command)) return { intent: "control", action: "PREV_STEP" };
  if (command === "暂停" || /^(?:暂停(?:一下)?|停一下)(?:倒)?计时(?:器)?$/u.test(command))
    return { intent: "control", action: "PAUSE_TIMER" };
  if (/^(?:开始|继续|恢复)(?:倒)?计时(?:器)?$/u.test(command))
    return { intent: "control", action: "START_TIMER" };
  if (/^(?:下一步|继续(?:下一步)?)$/u.test(command)) return { intent: "control", action: "NEXT_STEP" };
  const add = /^(?:增加|加)([1-9]\d?)(?:分钟|分)$/u.exec(command);
  if (add) return { intent: "control", action: "ADD_TIMER", seconds: Number(add[1]) * 60 };
  return { intent: "question", action: null };
}
