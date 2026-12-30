const DRINK_KEYWORD_REGEX =
  /ドリンク|酒|ビール|beer|タップ|tap|ワイン|wine|ウイスキー|ウィスキー|whisky|whiskey|焼酎|日本酒|リキュール|カクテル|サワー|ハイボール|チューハイ|ソフトドリンク|飲料|シャンパン|スパークリング|ジン|ウォッカ|ラム|テキーラ|ノンアル|バー|drink/i;

export const isDrinkCategoryName = (categoryName: string): boolean => {
  return DRINK_KEYWORD_REGEX.test(categoryName);
};
